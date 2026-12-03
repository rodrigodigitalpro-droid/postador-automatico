'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { viralCandidates, socialAccounts, publications } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getUserAccess, PAYWALL_MESSAGE } from '@/lib/access';
import { isRadarOwner, RADAR_NOT_AVAILABLE_MESSAGE } from '@/lib/radar-owner';
import { triggerTask } from '@/lib/trigger';
import { resolveXPost } from '@/lib/x-video';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { UserFacingError, toUserMessage } from '@/lib/action-error';

// ============================================================
// M-111 — RADAR DE VIRAIS (actions do painel).
//
// A vitrine de curadoria: o fundador aprova post a post. Cada ação aqui é a
// FRONTEIRA REAL de confiança (a UI esconde botões, mas um POST direto não).
//
// SEGURANÇA EDITORIAL (inegociável): conteúdo de TERCEIROS NUNCA publica
// automaticamente. buildViralReel só DISPARA a montagem — a task
// assemble-tweet-reel entrega uma publication 'pending' pra aprovação humana no
// dashboard, com a fonte creditada na legenda. Por isso o toast diz "entra na
// fila de aprovação" e NUNCA "vai publicar".
//
// W-71 — GATE DE DONO: o radar v1 é ferramenta SÓ do dono (lib/radar-owner).
// O card do radar importa estas actions, então elas chegam ao bundle de /radar
// de qualquer usuário logado — a página só esconde o formulário. Toda action
// que cria, monta ou varre confere isRadarOwner logo depois da sessão, antes
// de validar e de qualquer banco, rede, Trigger.dev ou revalidação. Exceção de
// propósito: dismissCandidate (só mexe em candidato do próprio usuário, sem
// custo; quem não é dono ainda limpa um card que tenha criado antes da
// guarda). Contrato testado em lib/radar-actions-dono.test.ts.
// ============================================================

/**
 * Busca o candidato, valida que pertence ao usuário e o retorna.
 * Lança Error se não encontrado ou se ownership falhar (mesmo padrão de
 * getOwnedPublication do actions.ts do dashboard).
 */
async function getOwnedCandidate(candidateId: string, userId: string) {
  const [candidate] = await db
    .select()
    .from(viralCandidates)
    .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
    .limit(1);

  if (!candidate) {
    throw new UserFacingError('Candidato não encontrado ou acesso negado');
  }
  return candidate;
}

// ============================================================
// ACTION 1: buildViralReel — dispara a montagem do tweet-reel
// ============================================================

const buildViralReelSchema = z.object({
  candidateId: z.string().min(1),
  phrase: z
    .string()
    .trim()
    .min(10, 'Escreva uma frase de recontextualização (mín. 10 caracteres).')
    .max(280, 'A frase é muito longa (máx. 280 caracteres).'),
  // M-128 — a conta NÃO é mais escolha da UI (regra do fundador: "sempre
  // simplificar"): a âncora é o Instagram ativo do usuário e o reel publica
  // nas redes-padrão da conta (fan-out do publish), igual ao post diário.
});

export type BuildViralReelResult =
  | { success: true }
  | { success: false; error: string };

export async function buildViralReel(
  candidateId: string,
  phrase: string,
): Promise<BuildViralReelResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  // W-71 — gate de dono (o mesmo do scanRadarNow; ver o topo do arquivo):
  // montar o reel gasta o Trigger.dev e o processamento do fundador.
  if (!isRadarOwner(userId)) {
    return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };
  }

  const parsed = buildViralReelSchema.safeParse({ candidateId, phrase });
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos' };
  }

  try {
    // Ownership: o candidato tem que ser do dono do radar logado (IDOR).
    const candidate = await getOwnedCandidate(parsed.data.candidateId, userId);

    // Guarda de mídia: sem video_url resolvido não há o que montar — EXCETO
    // YouTube (M-152): a task baixa o clipe na montagem via yt-dlp (o
    // sourceUrl basta). A UI já desabilita o botão, mas a server action é a
    // fronteira REAL.
    if (!candidate.videoUrl && candidate.sourcePlatform !== 'youtube') {
      return {
        success: false,
        error:
          'Este candidato ainda não tem vídeo pra montar. Post de texto do X? Use "Montar post".',
      };
    }

    // Só faz sentido montar a partir de um candidato 'new' (recém-descoberto,
    // aguardando triagem). Já usado/descartado/falho/em montagem = no-op
    // enganoso — erro específico por estado.
    if (candidate.status !== 'new') {
      const MOTIVO: Record<string, string> = {
        building: 'Este candidato já está sendo montado — aguarde o reel entrar na fila.',
        used: 'Este candidato já virou um reel — veja na fila do dashboard.',
        dismissed: 'Este candidato foi descartado.',
        failed: 'Este candidato falhou ao resolver a mídia — descarte-o.',
      };
      return {
        success: false,
        error: MOTIVO[candidate.status] ?? 'Este candidato não pode ser montado no estado atual.',
      };
    }

    // PAYWALL (W-26): montar um reel custa IA/processamento — exige plano ativo.
    const { entitled } = await getUserAccess(userId);
    if (!entitled) {
      return { success: false, error: PAYWALL_MESSAGE };
    }

    // M-128 — âncora resolvida no SERVER (mesmo padrão do post diário): o
    // Instagram ativo do usuário. As redes de publicação vêm das redes-padrão
    // dessa conta (a task resolve; o publish faz o fan-out).
    const [account] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, 'instagram'),
          eq(socialAccounts.isActive, true),
        ),
      )
      .limit(1);
    if (!account) {
      return { success: false, error: 'Conecte uma conta do Instagram primeiro.' };
    }

    // M-111 #2 — claim atômico: marca 'building' AQUI, antes do disparo, com
    // WHERE status='new' como lock otimista. Porquê: sem isto, dois cliques (ou
    // duas abas) na janela entre o disparo e a task marcar 'building' montariam
    // o MESMO candidato duas vezes. .returning() vazio = outro request ganhou.
    const claimed = await db
      .update(viralCandidates)
      .set({ status: 'building' })
      .where(
        and(
          eq(viralCandidates.id, candidate.id),
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.status, 'new'),
        ),
      )
      .returning({ id: viralCandidates.id });
    if (claimed.length === 0) {
      return {
        success: false,
        error: 'Este candidato já está sendo montado — aguarde o reel entrar na fila.',
      };
    }

    // Dispara a task do motor no shape EXATO do CONTRATO. A task baixa a mídia,
    // monta o reel e cria a publication 'pending' (nunca publica sozinho — o
    // 'building' redundante que ela seta é no-op sobre o claim acima).
    const trigger = await triggerTask('assemble-tweet-reel', {
      candidateId: candidate.id,
      phrase: parsed.data.phrase,
      socialAccountId: account.id,
      userId,
    });

    if (!trigger.ok) {
      // Rollback do claim: o motor nem chegou a rodar — devolve o candidato pra
      // triagem (WHERE status='building' pra não sobrescrever estado alheio).
      await db
        .update(viralCandidates)
        .set({ status: 'new' })
        .where(
          and(
            eq(viralCandidates.id, candidate.id),
            eq(viralCandidates.userId, userId),
            eq(viralCandidates.status, 'building'),
          ),
        );
      return {
        success: false,
        error: `Não foi possível iniciar a montagem: ${trigger.error}`,
      };
    }

    // O card sai da lista de 'new' assim que o motor marca 'building'; revalida
    // o radar e o dashboard (onde o reel 'pending' vai aparecer pra aprovação).
    revalidatePath('/radar');
    revalidatePath('/dashboard');

    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível iniciar a montagem do reel. Tente de novo.', 'buildViralReel') };
  }
}

// ============================================================
// ACTION 1b (M-151): buildTweetPrint — post de TEXTO do X vira post de
// IMAGEM (card de tweet estilo print) + legenda automática. Mesmo contrato
// de segurança do buildViralReel: pending SEMPRE, fonte creditada.
// ============================================================

const buildTweetPrintSchema = z.object({
  candidateId: z.string().min(1),
  // Ângulo da legenda é OPCIONAL (a IA escreve a legenda a partir do texto
  // do próprio post; a frase, quando dada, direciona o ângulo).
  phrase: z
    .string()
    .trim()
    .max(280, 'O ângulo é muito longo (máx. 280 caracteres).')
    .optional(),
});

export type BuildTweetPrintResult =
  | { success: true }
  | { success: false; error: string };

export async function buildTweetPrint(
  candidateId: string,
  phrase?: string,
): Promise<BuildTweetPrintResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  // W-71 — gate de dono (ver o topo do arquivo): montar o print gasta o
  // Trigger.dev e a IA da legenda.
  if (!isRadarOwner(userId)) {
    return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };
  }

  const parsed = buildTweetPrintSchema.safeParse({ candidateId, phrase });
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos' };
  }

  try {
    const candidate = await getOwnedCandidate(parsed.data.candidateId, userId);

    if (candidate.sourcePlatform !== 'x-text') {
      return {
        success: false,
        error: 'Este candidato não é um post de texto do X — use "Montar reel".',
      };
    }
    if (candidate.status !== 'new') {
      const MOTIVO: Record<string, string> = {
        building: 'Este post já está sendo montado — aguarde entrar na fila.',
        used: 'Este post já virou publicação — veja na fila do dashboard.',
        dismissed: 'Este candidato foi descartado.',
        failed: 'Este candidato falhou — descarte-o e cole o link de novo.',
      };
      return {
        success: false,
        error: MOTIVO[candidate.status] ?? 'Este candidato não pode ser montado agora.',
      };
    }

    const { entitled } = await getUserAccess(userId);
    if (!entitled) {
      return { success: false, error: PAYWALL_MESSAGE };
    }

    const [account] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, 'instagram'),
          eq(socialAccounts.isActive, true),
        ),
      )
      .limit(1);
    if (!account) {
      return { success: false, error: 'Conecte uma conta do Instagram primeiro.' };
    }

    // Claim atômico (mesmo lock otimista do buildViralReel).
    const claimed = await db
      .update(viralCandidates)
      .set({ status: 'building' })
      .where(
        and(
          eq(viralCandidates.id, candidate.id),
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.status, 'new'),
        ),
      )
      .returning({ id: viralCandidates.id });
    if (claimed.length === 0) {
      return {
        success: false,
        error: 'Este post já está sendo montado — aguarde entrar na fila.',
      };
    }

    const trigger = await triggerTask('assemble-tweet-print', {
      candidateId: candidate.id,
      socialAccountId: account.id,
      userId,
      ...(parsed.data.phrase ? { phrase: parsed.data.phrase } : {}),
    });

    if (!trigger.ok) {
      await db
        .update(viralCandidates)
        .set({ status: 'new' })
        .where(
          and(
            eq(viralCandidates.id, candidate.id),
            eq(viralCandidates.userId, userId),
            eq(viralCandidates.status, 'building'),
          ),
        );
      return {
        success: false,
        error: `Não foi possível iniciar a montagem: ${trigger.error}`,
      };
    }

    revalidatePath('/radar');
    revalidatePath('/dashboard');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível iniciar a montagem do print. Tente de novo.', 'buildTweetPrint') };
  }
}

// ============================================================
// ACTION 1c (M-155): scanRadarNow — dispara a VARREDURA sob demanda
// (pedido do fundador: "puxar no radar quando eu quiser, não ficar
// aguardando as 4 da manhã"). A mesma task do cron diário, on-demand.
// ============================================================

export type ScanRadarNowResult =
  | { success: true }
  | { success: false; error: string };

export async function scanRadarNow(): Promise<ScanRadarNowResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  try {
    // W-46 — GATE DE DONO. A task varre o radar do FUNDADOR (VIRAL_RADAR_USER_ID
    // no motor) e gasta a cota diária do YouTube dele; qualquer assinante podia
    // disparar via POST direto (a página só escondia o botão). Não-dono recebe
    // mensagem genérica — sem revelar o env nem quem tem acesso.
    if (!isRadarOwner(userId)) {
      return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };
    }

    // PAYWALL (a varredura gasta quota do YouTube + Gemini de frases).
    const { entitled } = await getUserAccess(userId);
    if (!entitled) {
      return { success: false, error: PAYWALL_MESSAGE };
    }

    // A task lê VIRAL_RADAR_USER_ID do env do motor (v1: radar do fundador);
    // o dedup por source_url torna varreduras repetidas inofensivas. O custo
    // real é quota da API do YouTube (~1.6k units/varredura de 10k/dia) — o
    // próprio limite diário segura abuso.
    //
    // ⚠️ M-205 — O ALVO MUDOU, E O ANTIGO NUNCA FUNCIONOU. Este botão chamava
    // 'discover-viral-clips', que é um `schedules.task`: a API do Trigger
    // ACEITA o disparo, devolve ok, e o run entra QUEUED — onde fica até
    // expirar em 10min sem nunca executar. O botão dizia "varredura
    // disparada" desde o M-155 e não varria nada. Só apareceu quando o radar
    // passou 61h sem trazer material (09→11/08) e não havia como forçar.
    // 'discover-viral-clips-run' é a task NORMAL que faz o trabalho.
    const trigger = await triggerTask('discover-viral-clips-run', {});
    if (!trigger.ok) {
      return {
        success: false,
        error: `Não foi possível disparar a varredura: ${trigger.error}`,
      };
    }

    revalidatePath('/radar');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível disparar a varredura. Tente de novo.', 'scanRadarNow') };
  }
}

// ============================================================
// ACTION 2: dismissCandidate — descarta um candidato da triagem
// ============================================================

export type DismissCandidateResult =
  | { success: true }
  | { success: false; error: string };

export async function dismissCandidate(
  candidateId: string,
): Promise<DismissCandidateResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  // W-71 — SEM gate de dono de propósito (ver o topo do arquivo): só descarta
  // candidato do próprio usuário e não gasta nada.

  if (typeof candidateId !== 'string' || candidateId.length === 0) {
    return { success: false, error: 'Candidato inválido' };
  }

  try {
    // Ownership embutido no WHERE (impossível descartar candidato de outro
    // usuário — IDOR). .returning() vazio = não era do usuário / não existe.
    const updated = await db
      .update(viralCandidates)
      .set({ status: 'dismissed' })
      .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
      .returning({ id: viralCandidates.id });

    if (updated.length === 0) {
      return { success: false, error: 'Candidato não encontrado ou acesso negado' };
    }

    revalidatePath('/radar');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível descartar o candidato. Tente de novo.', 'dismissCandidate') };
  }
}

// ============================================================
// ACTION 3: addManualCandidate — o fundador cola um link que encontrou
//
// M-123 — link do X/TWITTER é resolvido NA HORA (fxtwitter, grátis, sem
// chave): entra com video_url (MP4 do CDN do X), texto do tweet como title,
// @autor e views como score — destrava o "Montar reel" E o piloto automático
// (M-119c) no slot de reel. O X virou a fonte PRIMÁRIA do radar (decisão do
// fundador: é onde os virais do nicho circulam, e o formato tweet-reel é
// nativamente um post do X).
//
// IG/TikTok seguem FORA (sem download viável grátis): candidato entra com
// video_url NULL, botão travado — colar só PARQUEIA a descoberta humana.
// ============================================================

const addManualCandidateSchema = z.object({
  url: z
    .string()
    .trim()
    .url('Cole um link válido (http:// ou https://).')
    .max(2048, 'Link muito longo.')
    .refine(
      (u) => u.startsWith('http://') || u.startsWith('https://'),
      'O link precisa começar com http:// ou https://.',
    ),
});

export type AddManualCandidateResult =
  | { success: true; resolved: boolean }
  | { success: false; error: string };

export async function addManualCandidate(
  url: string,
): Promise<AddManualCandidateResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  // W-71 — gate de dono (ver o topo do arquivo): colar link grava candidato,
  // consulta o fxtwitter e dispara o enrich (Gemini) na cota do fundador. Era
  // a brecha maior: nem plano esta action exigia.
  if (!isRadarOwner(userId)) {
    return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };
  }

  const parsed = addManualCandidateSchema.safeParse({ url });
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Link inválido' };
  }

  try {
    // M-131 — DEDUP HONESTO (caso real do fundador: colou um link já
    // descartado e ele "sumiu" — o onConflictDoNothing engolia em silêncio e o
    // card antigo, descartado, não aparece na lista). Regra nova: colar de novo
    // é INTENÇÃO — descartado/falho REVIVE como 'new'; ativo avisa onde está.
    const [existing] = await db
      .select({ id: viralCandidates.id, status: viralCandidates.status })
      .from(viralCandidates)
      .where(
        and(
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.sourceUrl, parsed.data.url),
        ),
      )
      .limit(1);

    // M-151 (upgrade in-place) — candidato 'new' que ficou PARQUEADO como
    // 'manual' (colado antes do resolvedor atual, ex.: post de texto do X
    // pré-M-151): colar o MESMO link de novo re-resolve e faz o upgrade do
    // card (x/x-text) em vez de só dizer "já está no radar". Buscamos a
    // plataforma junto pra decidir.
    const [existingFull] = existing
      ? await db
          .select({ sourcePlatform: viralCandidates.sourcePlatform })
          .from(viralCandidates)
          .where(eq(viralCandidates.id, existing.id))
          .limit(1)
      : [undefined];
    const isUpgradeableManual =
      existing?.status === 'new' && existingFull?.sourcePlatform === 'manual';
    if (
      existing &&
      !isUpgradeableManual &&
      (existing.status === 'new' || existing.status === 'building')
    ) {
      return {
        success: false,
        error:
          existing.status === 'building'
            ? 'Esse link já está no radar e o reel dele está sendo montado.'
            : 'Esse link já está no radar — o card dele está logo abaixo.',
      };
    }
    if (existing && existing.status === 'used') {
      // M-155 — 'used' ÓRFÃO (caso real 18/07: o fundador excluiu o post do
      // print e o link ficou travado pra sempre com "já virou reel"): se a
      // publication vinculada NÃO existe mais, colar de novo REVIVE o
      // candidato (mesma intenção do M-131).
      const [usedRow] = await db
        .select({ usedPublicationId: viralCandidates.usedPublicationId })
        .from(viralCandidates)
        .where(eq(viralCandidates.id, existing.id))
        .limit(1);
      const pubId = usedRow?.usedPublicationId ?? null;
      const [pubAlive] = pubId
        ? await db
            .select({ id: publications.id })
            .from(publications)
            .where(eq(publications.id, pubId))
            .limit(1)
        : [undefined];
      if (pubAlive) {
        return {
          success: false,
          error: 'Esse link já virou post — procure na fila do dashboard.',
        };
      }
      // Post excluído → segue pro fluxo de revive abaixo (existing tratado).
    }

    // M-123/M-151 — link do X? Resolve o post INTEIRO na hora (fxtwitter):
    // com vídeo → candidato de tweet-REEL ('x'); TEXTO puro → candidato de
    // tweet-PRINT ('x-text', o card do tweet vira post de imagem). Falha
    // graciosa: null → parqueia como antes (sem vídeo, botão travado).
    const xPost = await resolveXPost(parsed.data.url);
    const sourcePlatform = xPost?.hasVideo
      ? 'x'
      : xPost?.text
        ? 'x-text'
        : 'manual';
    const resolvedFields = xPost
      ? {
          sourcePlatform,
          videoUrl: xPost.videoUrl,
          thumbnailUrl: xPost.thumbnailUrl,
          title: xPost.text ?? parsed.data.url,
          author: xPost.author,
          score: xPost.views,
        }
      : null;

    let candidateId: string | null = null;
    if (existing) {
      // M-131 — REVIVE (status era 'dismissed'/'failed'): volta pra 'new' e
      // re-resolve os campos do X (um link parqueado antes do M-123, ou cuja
      // resolução falhou na época, ganha o vídeo agora se o fxtwitter entregar).
      const [revived] = await db
        .update(viralCandidates)
        .set({
          status: 'new',
          failReason: null,
          // M-155 — revive de 'used' órfão: solta o vínculo com o post morto.
          usedPublicationId: null,
          // M-159 — nota do juiz é opinião do PASSADO: o revive re-julga (o
          // enrich roda de novo) — nota velha ao lado de frase nova confunde.
          judgeNote: null,
          ...(resolvedFields ?? {}),
        })
        .where(
          and(eq(viralCandidates.id, existing.id), eq(viralCandidates.userId, userId)),
        )
        .returning({ id: viralCandidates.id });
      candidateId = revived?.id ?? null;
    } else {
      const inserted = await db
        .insert(viralCandidates)
        .values({
          userId,
          sourcePlatform,
          sourceUrl: parsed.data.url,
          // X com vídeo → MP4 do CDN (destrava Montar reel + autopilot);
          // X texto → sem vídeo, mas destrava "Montar post" (print — M-151);
          // IG/TikTok → sem vídeo, o botão fica travado (parqueia a descoberta).
          videoUrl: xPost?.videoUrl ?? null,
          thumbnailUrl: xPost?.thumbnailUrl ?? null,
          title: xPost?.text ?? parsed.data.url,
          author: xPost?.author ?? null,
          score: xPost?.views ?? 0,
          status: 'new',
        })
        // Corrida entre duas abas: o SELECT acima não viu, o UNIQUE segura.
        .onConflictDoNothing()
        .returning({ id: viralCandidates.id });
      candidateId = inserted[0]?.id ?? null;
    }

    // M-129 — candidato do X RESOLVIDO: o texto do tweet É a notícia — dispara
    // a geração da frase de recontextualização no motor (enrich-radar-candidate)
    // pro campo já vir preenchido no card (o AutoRefresh do /radar traz a frase
    // quando pronta). BEST-EFFORT: falha do disparo NUNCA falha o paste — o
    // fluxo de hoje (campo vazio, o humano escreve) segue valendo.
    if (xPost && candidateId) {
      const trigger = await triggerTask('enrich-radar-candidate', {
        candidateId,
        userId,
      });
      if (!trigger.ok) {
        console.warn(
          `[radar] enrich-radar-candidate não disparou (paste segue normal): ${trigger.error}`,
        );
      }
    }

    revalidatePath('/radar');
    return { success: true, resolved: Boolean(xPost) };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível adicionar o link. Tente de novo.', 'addManualCandidate') };
  }
}
