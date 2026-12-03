'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { eq, and, inArray } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  socialAccounts,
  subscriptions,
  users,
  linkClicks,
  publications,
  dmReplies,
  viralCandidates,
  commentDrafts,
  commentTargets,
  enqueueRuns,
  enqueueRunSlots,
  systemAlerts,
  radarRuns,
} from '@/db/schema';
import { deleteR2Objects } from '@/lib/r2-presign';
import { publicationMediaUrls, r2KeysFromUrls } from '@/lib/r2-keys';
import { getStripe } from '@/lib/stripe';
import {
  isPlatform,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  SUPPORTED_PLATFORMS,
  DERIVED_FROM_INSTAGRAM,
  zernioPlatformsForUser,
} from '@/lib/platforms';
import { isKnownNiche } from '@/lib/niche-windows';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { toUserMessage } from '@/lib/action-error';

// ============================================================
// W-32 — Desconectar uma rede social (controle do usuário).
// M-117 — desconexão SUAVE: apaga as credenciais (tokens) e desativa a
// conta (isActive=false), PRESERVANDO o histórico de posts/métricas. O
// DELETE físico original disparava o ON DELETE CASCADE de publications e
// apagava todo o histórico da conta — e como reconectar é o caminho pra
// conceder escopos novos, o custo era o histórico inteiro (incidente
// real em 2026-07-09). Reconectar reativa a MESMA linha (upsert por
// userId+platformAccountId no callback). Apagar tudo de verdade continua
// disponível na exclusão de conta (LGPD, zona de perigo).
// ============================================================
export type DisconnectResult = { success: true } | { success: false; error: string };

export async function disconnectSocialAccount(platform: string): Promise<DisconnectResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  if (!isPlatform(platform)) {
    return { success: false, error: 'Plataforma inválida' };
  }

  try {
    await db
      .update(socialAccounts)
      .set({
        isActive: false,
        // Credenciais somem de verdade (accessToken é NOT NULL → string vazia).
        // Todos os caminhos do motor que carregam conta por id checam
        // isActive/accessToken antes de decifrar (collect-insights e o refresh
        // pós-190 do publish ganharam a guarda no M-117).
        accessToken: '',
        refreshToken: null,
        tokenExpiresAt: null,
      })
      .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.platform, platform)));
    revalidatePath('/settings');
    revalidatePath('/dashboard');
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: toUserMessage(err, 'Erro ao desconectar. Tente de novo.', 'disconnectSocialAccount'),
    };
  }
}

// ============================================================
// W-01 — atualizar configurações da conta social pós-onboarding
// W-03 — exclusão de conta e dados (LGPD art. 18)
// ============================================================

const updateSettingsSchema = z.object({
  socialAccountId: z.string().min(1),
  nicho: z.string().trim().min(3).max(200),
  tom: z.enum(['formal', 'casual', 'inspirador', 'humoristico']),
  idioma: z.enum(['pt-BR', 'en-US', 'es-ES']),
  // frequencia é legado — ignorado; a agenda (scheduleDays + postsPerDay) é a fonte de verdade.
  frequencia: z.coerce.number().int().min(1).max(7).optional(),
  // M-109 #controle-de-marca — controles do conteúdo da própria marca. Opcionais
  // (payload antigo sem esses campos continua válido → o .set() abaixo só grava
  // quando presentes, preservando o valor atual da conta):
  //   trendjackingEnabled / followSlideEnabled: boolean on/off.
  //   reelVoice: '' (padrão do sistema → grava null) | masculina | feminina.
  trendjackingEnabled: z.boolean().optional(),
  followSlideEnabled: z.boolean().optional(),
  reelVoice: z.enum(['', 'masculina', 'feminina']).optional(),
  // M-119c #radar-no-piloto — reels do radar no piloto automático. Opcional
  // pelo mesmo motivo dos controles M-109 (payload antigo continua válido).
  radarAutopilotEnabled: z.boolean().optional(),
});

export type UpdateSettingsResult =
  | { success: true }
  | { success: false; error: string };

export async function updateAccountSettings(
  rawData: unknown,
): Promise<UpdateSettingsResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = updateSettingsSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Dados inválidos — revise os campos.' };
  }
  const {
    socialAccountId,
    nicho,
    tom,
    idioma,
    trendjackingEnabled,
    followSlideEnabled,
    reelVoice,
    radarAutopilotEnabled,
  } = parsed.data;

  // AUD-F7 — validação de nicho NÃO-BLOQUEANTE (WARN). Decisão de produto: o
  // nicho é campo LIVRE por design (input de texto; o motor cai no perfil
  // default via resolveNicheProfile quando não reconhece). Bloquear aqui
  // rejeitaria nichos legítimos (ex.: 'pets', 'viagens', descrições longas) e
  // quebraria o produto. Então só REGISTRAMOS quando o nicho não casa com o
  // registro do motor — assim o operador vê que a conta rodará no default
  // (janelas/queries genéricas) em vez de perfil dedicado.
  if (!isKnownNiche(nicho)) {
    console.warn(
      `[settings] nicho não reconhecido pelo registro do motor — rodará no perfil default (janelas/queries genéricas): "${nicho}" (conta ${socialAccountId})`,
    );
  }

  // M-109 #controle-de-marca — só grava os controles de marca quando vieram no
  // payload (opcionais): preserva o valor atual da conta se o form antigo/parcial
  // não os enviar. reelVoice '' = padrão do sistema → grava null (o motor usa a
  // voz padrão configurada pelo sistema quando reel_voice é NULL).
  const brandControls: {
    trendjackingEnabled?: boolean;
    followSlideEnabled?: boolean;
    reelVoice?: string | null;
    radarAutopilotEnabled?: boolean;
  } = {};
  if (trendjackingEnabled !== undefined)
    brandControls.trendjackingEnabled = trendjackingEnabled;
  if (followSlideEnabled !== undefined)
    brandControls.followSlideEnabled = followSlideEnabled;
  if (reelVoice !== undefined)
    brandControls.reelVoice = reelVoice === '' ? null : reelVoice;
  // M-119c #radar-no-piloto — mesmo padrão dos toggles M-109 (só grava quando
  // presente no payload).
  if (radarAutopilotEnabled !== undefined)
    brandControls.radarAutopilotEnabled = radarAutopilotEnabled;

  try {
    // Ownership embutido no WHERE (anti-IDOR, mesmo padrão das demais actions).
    // frequencia NÃO é gravada aqui — a agenda (scheduleDays + postsPerDay) é a fonte de verdade.
    const updated = await db
      .update(socialAccounts)
      .set({ nicho, tom, idioma, ...brandControls, updatedAt: new Date() })
      .where(
        and(
          eq(socialAccounts.id, socialAccountId),
          eq(socialAccounts.userId, session.user.id),
        ),
      )
      .returning({ id: socialAccounts.id });

    if (updated.length === 0) {
      return { success: false, error: 'Conta não encontrada ou acesso negado.' };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível salvar as configurações. Tente de novo.', 'updateAccountSettings') };
  }
}

// ============================================================
// M-114 #comment-to-DM — OPT-IN do funil comentário→direct.
// Liga/desliga social_accounts.comment_dm_enabled. Quando ligado, o MOTOR
// (não a IA) appenda a linha determinística de convite à legenda dos posts com
// link rastreável real e o cron comment-dm entrega o link no direct de quem
// comenta a keyword. Nasce OPT-IN (default false): a promessa só existe onde a
// entrega existe. Mesmo padrão de toggle dos controles de marca (M-109):
// Zod + ownership embutido no WHERE (anti-IDOR).
// ============================================================
const commentDmSchema = z.object({
  socialAccountId: z.string().min(1),
  enabled: z.boolean(),
});

export type SetCommentDmResult =
  | { success: true }
  | { success: false; error: string };

export async function setCommentDmEnabled(
  rawData: unknown,
): Promise<SetCommentDmResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = commentDmSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Dados inválidos.' };
  }
  const { socialAccountId, enabled } = parsed.data;

  try {
    // Ownership embutido no WHERE (anti-IDOR, mesmo padrão das demais actions).
    const updated = await db
      .update(socialAccounts)
      .set({ commentDmEnabled: enabled, updatedAt: new Date() })
      .where(
        and(
          eq(socialAccounts.id, socialAccountId),
          eq(socialAccounts.userId, session.user.id),
        ),
      )
      .returning({ id: socialAccounts.id });

    if (updated.length === 0) {
      return { success: false, error: 'Conta não encontrada ou acesso negado.' };
    }
    revalidatePath('/settings');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível alterar a resposta por DM. Tente de novo.', 'setCommentDmEnabled') };
  }
}

// ============================================================
// v4.3 — AGENDA DO PILOTO AUTOMÁTICO
// Dias da semana + horários (fixos OU picos automáticos com N posts/dia)
// + redes-padrão. O motor lê estes campos no cron diário.
// ============================================================

const scheduleSchema = z.object({
  socialAccountId: z.string().min(1),
  /** Dias 0-6 (0=domingo). Vazio ou 7 dias = todos os dias. */
  scheduleDays: z.array(z.number().int().min(0).max(6)).max(7),
  mode: z.enum(['peak', 'fixed']),
  /**
   * F4 (M-108) — horários fixos HH:MM (BRT), máx. 3 — usados só no modo 'fixed'.
   * Todo horário >= '07:00': o cron planeja o dia às ~06:00 (Brasília), então
   * qualquer horário anterior nunca chega a publicar (a janela já passou quando
   * o planejamento roda). Comparação lexicográfica funciona por serem 'HH:MM'
   * zero-padded de largura fixa.
   */
  scheduleTimes: z
    .array(z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/))
    .max(3)
    .refine((times) => times.every((t) => t >= '07:00'), {
      message:
        'o robô planeja o dia às ~06:00 (Brasília) — use horários a partir das 07:00',
    }),
  /** Posts por dia no modo 'peak' (picos automáticos do nicho). */
  postsPerDay: z.coerce.number().int().min(1).max(3),
  // M-199 — o teto acompanha SUPPORTED_PLATFORMS (era 6, fixo, e a entrada do
  // Story levaria o total a 8). Número mágico defasado aqui vira erro de
  // validação silencioso pro dono, que marca a rede e o salvamento recusa.
  defaultPlatforms: z
    .array(z.string())
    .min(1)
    .max(SUPPORTED_PLATFORMS.length),
  /**
   * M-60 — cadência do texto puro do Threads, em horas.
   * F2 (M-108) — sentinela: -1 = DESLIGADO explícito (o motor não cai no env);
   * 0 = 'padrão do sistema' (usa fallback do env); >0 = intervalo escolhido.
   */
  threadsTextIntervalHours: z.coerce.number().int().min(-1).max(24),
});

export type UpdateScheduleResult =
  | { success: true }
  | { success: false; error: string };

export async function updateAutopilotSchedule(
  rawData: unknown,
): Promise<UpdateScheduleResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  const parsed = scheduleSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Dados inválidos — revise a agenda.' };
  }
  const {
    socialAccountId,
    scheduleDays,
    mode,
    scheduleTimes,
    postsPerDay,
    threadsTextIntervalHours,
  } = parsed.data;

  if (mode === 'fixed' && scheduleTimes.length === 0) {
    return {
      success: false,
      error: 'Informe pelo menos um horário fixo (ou use os picos automáticos).',
    };
  }

  // Redes-padrão: plataformas válidas + automatizáveis ('ready') OU via
  // ZERNIO (tiktok/linkedin, só pro dono — M-143). Publicar em rede via
  // Zernio no autopilot é a Fase 2 (full-auto).
  const zernioSet = new Set<string>(zernioPlatformsForUser(userId));
  const platforms = parsed.data.defaultPlatforms.filter(
    (p) =>
      isPlatform(p) &&
      (PLATFORM_AUTOMATION[p] === 'ready' || zernioSet.has(p)),
  );
  if (platforms.length === 0) {
    return { success: false, error: 'Escolha pelo menos uma rede válida.' };
  }
  const connected = await db
    .select({ platform: socialAccounts.platform })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)));
  const connectedSet = new Set(connected.map((c) => c.platform));
  // M-199d — TODA rede derivada do Instagram conta como conectada quando o IG
  // está. Antes esta linha citava só 'facebook' e o Story caía no `missing`
  // abaixo: o dono marcava a rede, o salvamento era RECUSADO inteiro com
  // "Conecte primeiro: Instagram (Story)" e nada era gravado — sintoma real
  // em 08/08 (redes-padrão continuaram as de 27/07).
  //
  // A lista vive em web/lib/platforms.ts e é a MESMA que o card de conexões
  // usa. Quarto lugar nesta semana onde "rede derivada" precisou ser ensinada
  // de novo; agora é uma constante, não um if literal em cada arquivo.
  if (connectedSet.has('instagram')) {
    for (const d of DERIVED_FROM_INSTAGRAM) connectedSet.add(d);
  }
  // Rede via Zernio conta como "conectada" (a conta vive no Zernio).
  const missing = platforms.filter(
    (p) => !connectedSet.has(p) && !zernioSet.has(p),
  );
  if (missing.length > 0) {
    return {
      success: false,
      error: `Conecte primeiro: ${missing
        .map((p) => (isPlatform(p) ? PLATFORM_LABEL[p] : p))
        .join(', ')}.`,
    };
  }

  const daysJson =
    scheduleDays.length === 0 || scheduleDays.length === 7
      ? null // todos os dias
      : JSON.stringify(Array.from(new Set(scheduleDays)).sort());
  const timesJson =
    mode === 'fixed' ? JSON.stringify(Array.from(new Set(scheduleTimes))) : null;

  try {
    const updated = await db
      .update(socialAccounts)
      .set({
        scheduleDays: daysJson,
        scheduleTimes: timesJson,
        postsPerDay,
        defaultPlatforms: JSON.stringify(platforms),
        threadsTextIntervalHours,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialAccounts.id, socialAccountId),
          eq(socialAccounts.userId, userId),
        ),
      )
      .returning({ id: socialAccounts.id });

    if (updated.length === 0) {
      return { success: false, error: 'Conta não encontrada ou acesso negado.' };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível salvar o horário do piloto automático. Tente de novo.', 'updateAutopilotSchedule') };
  }
}

export type DeleteAccountResult = { success: false; error: string };

/**
 * Exclui a conta do usuário e TODOS os seus dados (LGPD art. 18).
 *
 * Ordem: (1) cancela a assinatura Stripe (best-effort — a exclusão não pode
 * ficar refém do gateway); (2) coleta as URLs de mídia das publicações (antes
 * do CASCADE apagá-las); (3) numa transação: anonimiza link_clicks, apaga as
 * tabelas SEM FK para user (W-53 — dm_replies, viral_candidates,
 * comment_drafts, comment_targets, enqueue_run_slots via run, enqueue_runs,
 * system_alerts, radar_runs) e por último a linha de `user` —
 * sessions/accounts/social_accounts/publications/subscriptions/
 * brand_strategies/comment_replies caem por CASCADE; (4) depois do commit,
 * best-effort: apaga as mídias do usuário no R2 (W-53). Em sucesso,
 * redireciona para a home (sessão morta).
 */
export async function deleteMyAccount(): Promise<DeleteAccountResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;
  let mediaUrls: string[] = [];

  try {
    // (1) Stripe — best-effort.
    try {
      const [sub] = await db
        .select({ stripeSubscriptionId: subscriptions.stripeSubscriptionId })
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .limit(1);
      if (sub?.stripeSubscriptionId) {
        await getStripe().subscriptions.cancel(sub.stripeSubscriptionId);
      }
    } catch (stripeErr) {
      console.error('[settings] falha ao cancelar Stripe (seguindo com exclusão):', stripeErr);
    }

    // (2) W-53 — URLs de mídia ANTES do CASCADE levar as publicações.
    const pubs = await db
      .select({
        mediaUrl: publications.mediaUrl,
        mediaUrls: publications.mediaUrls,
        coverUrl: publications.coverUrl,
        mediaUrlNoMusic: publications.mediaUrlNoMusic,
      })
      .from(publications)
      .where(eq(publications.userId, userId));
    mediaUrls = pubs.flatMap(publicationMediaUrls);

    // (3) Tudo ou nada: sem FK não cascateia, então apaga explicitamente
    // (W-53) e só então o user. Falha no meio = rollback, conta intacta.
    await db.transaction(async (tx) => {
      // link_clicks não tem FK — anonimizar (métrica agregada do link público).
      await tx
        .update(linkClicks)
        .set({ userId: null, socialAccountId: null, publicationId: null })
        .where(eq(linkClicks.userId, userId));

      const runIds = tx
        .select({ id: enqueueRuns.id })
        .from(enqueueRuns)
        .where(eq(enqueueRuns.userId, userId));
      await tx.delete(enqueueRunSlots).where(inArray(enqueueRunSlots.runId, runIds));
      await tx.delete(enqueueRuns).where(eq(enqueueRuns.userId, userId));
      await tx.delete(dmReplies).where(eq(dmReplies.userId, userId));
      // Fase 14 (1c) — viral_candidate_signals (sinais do radar, um por candidato)
      // sai junto: a FK da migration 0024 é ON DELETE CASCADE.
      await tx.delete(viralCandidates).where(eq(viralCandidates.userId, userId));
      await tx.delete(commentDrafts).where(eq(commentDrafts.userId, userId));
      await tx.delete(commentTargets).where(eq(commentTargets.userId, userId));
      await tx.delete(systemAlerts).where(eq(systemAlerts.userId, userId));
      await tx.delete(radarRuns).where(eq(radarRuns.userId, userId));

      // Exclusão com CASCADE de todo o grafo de dados do usuário.
      await tx.delete(users).where(eq(users.id, userId));
    });
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível excluir a conta. Tente de novo ou fale com o suporte.', 'deleteMyAccount') };
  }

  // (4) W-53 — R2 best-effort, DEPOIS do commit (o banco já não referencia as
  // mídias). deleteR2Objects nunca lança; o catch é só cinto de segurança.
  try {
    const keys = r2KeysFromUrls(mediaUrls, process.env.R2_PUBLIC_DOMAIN);
    const { deleted, failed } = await deleteR2Objects(userId, keys);
    if (failed) {
      console.error(`[settings] W-53 — R2: ${deleted} apagado(s), ${failed} falha(s) na exclusão da conta`);
    }
  } catch (r2Err) {
    console.error('[settings] W-53 — falha ao apagar mídias no R2 (seguindo):', r2Err);
  }

  redirect('/?conta=excluida');
}
