// trigger/enqueue-threads-text.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { and, eq, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, subscriptions } from "../src/db/schema.js";
import { hasActiveAccess } from "../src/billing/access.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import { generateThreadsTextPost } from "../src/generation/gemini-client.js";
import {
  loadRecentContent,
  summarizeRecentContentForPrompt,
} from "../src/generation/recent-content.js";
import {
  getOrCreateDailyBrief,
  formatMarketBriefForPrompt,
  isStrongNewsBrief,
  todayUTC,
} from "../src/intelligence/market-intel.js";
import {
  scoreContentQuality,
  QUALITY_GATE_THRESHOLD,
} from "../src/generation/quality-gate.js";
import {
  evaluateGeneratedContent,
  hasHardSlop,
} from "../src/generation/anti-slop-guard.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
import {
  resolveThreadsTextIntervalHours,
  isThreadsTextDue,
} from "../src/orchestration/threads-text-cadence.js";
import { isScheduledDay } from "../src/scheduling/schedule-plan.js";

/**
 * enqueue-threads-text — Opção 2: posts de TEXTO PURO nativos do Threads.
 *
 * Threads é text-first; o fundador quer cadência ALTA de frases de impacto curtas
 * (mais frequente que os posts visuais). Esta task agendada roda DE HORA EM HORA,
 * mas o intervalo EFETIVO é POR CONTA (M-60):
 *   - coluna `threadsTextIntervalHours` do painel (>0) → MANDA (selecionável em /settings)
 *   - senão, fallback global do env `THREADS_TEXT_INTERVAL_HOURS`
 *   - ambos <=0 / ausentes → DESLIGADO (default seguro: nenhum post, nenhum custo)
 * Como o cron roda toda hora, "a cada N horas" é decidido por conta comparando o
 * ÚLTIMO post de texto: só gera se faz >= N horas (controle fino sem redeploy).
 *
 * Elegibilidade (por conta): Instagram ativo (fonte do tom de marca) + dono com
 * plano ativo/trial (paywall) + dono com conta Threads ativa (destino real). O
 * post entra com targetPlatforms=["threads"]; o fan-out (publish-approved) já
 * PULA redes que não aceitam "text" e resolve a conta Threads do dono.
 *
 * Status segue o autoPublishMode da conta (auto→approved, gate→nota, manual→
 * pending), igual ao enqueue-content. Erros são isolados POR CONTA.
 */
export const enqueueThreadsTextTask = schedules.task({
  id: "enqueue-threads-text",
  cron: "0 * * * *", // toda hora; o intervalo real vem da conta (painel) + env + último post
  run: async () => {
    const envInterval = Number(process.env.THREADS_TEXT_INTERVAL_HOURS ?? 0);

    // Fontes do tom de marca = contas Instagram ativas.
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram")
        )
      );
    if (accounts.length === 0) {
      return { disabled: false, enqueued: 0, skipped: 0 };
    }

    // Intervalo efetivo por conta (coluna do painel > 0, senão env). 0 = desligada.
    const intervalByAccount = new Map<string, number>();
    for (const a of accounts) {
      const hrs = resolveThreadsTextIntervalHours(
        a.threadsTextIntervalHours,
        envInterval
      );
      if (hrs > 0) intervalByAccount.set(a.id, hrs);
    }
    if (intervalByAccount.size === 0) {
      logger.info(
        "enqueue-threads-text: desligado (nenhuma conta com cadência no painel nem env)"
      );
      return { disabled: true, enqueued: 0, skipped: 0 };
    }

    const ownerIds = [...new Set(accounts.map((a) => a.userId))];

    // Paywall: só donos com plano ativo/trial.
    const now = new Date();
    const subs = await db
      .select({
        userId: subscriptions.userId,
        status: subscriptions.status,
        trialEndsAt: subscriptions.trialEndsAt,
      })
      .from(subscriptions)
      .where(inArray(subscriptions.userId, ownerIds));
    const entitled = new Set(
      subs.filter((s) => hasActiveAccess(s, now)).map((s) => s.userId)
    );

    // Destino: donos que têm conta Threads ATIVA (senão não há onde publicar).
    const threadsAccounts = await db
      .select({ userId: socialAccounts.userId })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "threads")
        )
      );
    const hasThreads = new Set(threadsAccounts.map((a) => a.userId));

    let enqueued = 0;
    let skipped = 0;

    for (const account of accounts) {
      try {
        const intervalHours = intervalByAccount.get(account.id);
        if (!intervalHours) {
          skipped++; // cadência de texto desligada nesta conta
          continue;
        }
        if (!entitled.has(account.userId)) {
          skipped++;
          continue;
        }
        if (!hasThreads.has(account.userId)) {
          skipped++; // dono não conectou o Threads → nada a fazer
          continue;
        }
        // M-68 #3 — respeita os DIAS da agenda (igual ao autopilot visual em
        // enqueue-for-active-accounts). Sem isto, o texto puro saía em dias que
        // o usuário pausou via scheduleDays.
        if (!isScheduledDay(account.scheduleDays)) {
          skipped++;
          continue;
        }

        // AUD-F7 — âncora da cadência = último post PUBLICADO (publishedAt), não
        // createdAt. PORQUÊ: um post aprovado com ATRASO (criado 8h, publicado
        // 14h) contava como "8h" e o próximo texto saía colado no das 14h. Ancorar
        // no publishedAt real espaça de fato os posts. Posts nunca publicados
        // (status != 'published', logo publishedAt NULL) NÃO contam pra cadência —
        // por isso filtramos status='published' e ordenamos por desc(publishedAt).
        const [last] = await db
          .select({ publishedAt: publications.publishedAt })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              eq(publications.format, "text"),
              eq(publications.status, "published")
            )
          )
          .orderBy(desc(publications.publishedAt))
          .limit(1);
        // Decisão pura (testável) — ver isThreadsTextDue em threads-text-cadence.
        if (!isThreadsTextDue(last?.publishedAt, intervalHours, now)) {
          skipped++;
          continue;
        }

        const { config, skipReason } = accountToClientConfig(account);
        if (!config) {
          skipped++;
          logger.warn("enqueue-threads-text: conta pulada", {
            socialAccountId: account.id,
            reason: skipReason,
          });
          continue;
        }
        const parsed = ClientConfigSchema.safeParse(config);
        if (!parsed.success) {
          skipped++;
          continue;
        }

        // Anti-repetição de tópico: ganchos recentes da conta → não repetir
        // (essencial na cadência alta do texto puro). Degradação graciosa.
        const recentContent = summarizeRecentContentForPrompt(
          await loadRecentContent(account.id)
        );

        // M-72 — PULSO DE MERCADO (grounded, M-34): ancora o post no que está
        // acontecendo HOJE na IA (mata o "2024"/genérico). Mesma infra do visual,
        // CACHEADA por nicho/dia (quase sempre cache hit = custo zero). best-effort.
        let marketPulse: string | undefined;
        let newsMode = false;
        try {
          const brief = await getOrCreateDailyBrief(parsed.data.nicho);
          if (brief) {
            // M-90 — quando há NOTÍCIA REAL quente (lançamento/evento/treta), ela
            // é o TEMA do post (newsMode), não tempero — mata o "Verão da IA". O
            // getOrCreateDailyBrief já reusa um brief recente com fato real quando
            // o do dia caiu no fallback sazonal, então newsMode volta a ligar.
            // M-109 #controle-de-marca — o CLIENTE controla o trendjacking. Este
            // caminho ligava o newsMode SEM gate nenhum (ao contrário do visual em
            // generate-content); agora respeita trendjackingEnabled da conta:
            // desligado → sem news mode E sem os ângulos de trend amplo (filtro no
            // format, pois o brief é cacheado por nicho). Brand-safety segue sempre.
            const trendjackingOn = parsed.data.trendjackingEnabled !== false;
            newsMode = trendjackingOn && isStrongNewsBrief(brief);
            marketPulse = formatMarketBriefForPrompt(brief, newsMode, {
              allowBroadTrends: trendjackingOn,
            });
          }
        } catch {
          // pulso nunca derruba o cron — sem ele, o prompt cai no modo "sem data/sem número inventado"
        }

        // Geração do post de texto (1 chamada, sem refino — cadência alta). M-72:
        // dateISO mata o ano de memória; variationSeed varia ângulo+molde entre posts/dia.
        // M-90: newsMode liga o <news_directive> (notícia = tema).
        const content = await generateThreadsTextPost(
          parsed.data,
          marketPulse,
          recentContent || undefined,
          { dateISO: todayUTC(now), variationSeed: now.getTime() },
          newsMode
        );

        // M-70 — TRAVA ANTI-SLOP: o texto puro é 1 chamada SEM otimizador e é a
        // cadência MAIS ALTA → o piso determinístico é ainda mais importante aqui.
        // Violação dura (CTA desonesta / clichê) nunca auto-publica.
        const slop = evaluateGeneratedContent(content);

        // Status: respeita o autoPublishMode da conta (igual ao enqueue-content).
        let status: "pending" | "approved" = "pending";
        let qualityScore: number | null = null;
        let qualityNotes: string | null = null;
        const mode = account.autoPublishMode ?? "manual";
        if (mode === "auto") {
          // M-93 — piloto automático NÃO enfileira post com violação DURA
          // (oferta/material/URL inventados): DESCARTA (o fundador não revisa
          // no piloto total e não quer post falso na fila). Manual/gate → pending.
          if (hasHardSlop(slop)) {
            logger.warn(
              "enqueue-threads-text: post DESCARTADO (slop duro no piloto automático)",
              { socialAccountId: account.id, violations: slop.hardViolations }
            );
            skipped++;
            continue;
          }
          status = "approved";
        } else if (mode === "gate") {
          const verdict = await scoreContentQuality(content, parsed.data.nicho);
          if (verdict) {
            qualityScore = verdict.score;
            qualityNotes = verdict.notes;
            if (verdict.score >= QUALITY_GATE_THRESHOLD && !hasHardSlop(slop))
              status = "approved";
          }
        }

        // M-125 — aplica as hashtags saneadas (genéricas fora + teto de 8) na
        // linha publicada. O report sempre as calculou, mas era só consultivo:
        // a linha gravava as tags CRUAS da IA. Texto do Threads raramente tem
        // hashtag, mas quando tem, a mesma política vale.
        const publishContent =
          slop.removedHashtags.length > 0 || slop.overflowHashtags.length > 0
            ? { ...content, hashtags: slop.cleanedHashtags }
            : content;

        const row = buildPublicationRow({
          id: randomUUID(),
          userId: parsed.data.userId!,
          socialAccountId: parsed.data.socialAccountId!,
          generatedContent: publishContent,
          produced: { format: "text" },
          status,
          qualityScore,
          qualityNotes,
          targetPlatforms: ["threads"], // texto puro só vai pro Threads
        });
        await db.insert(publications).values(row);
        enqueued++;
        logger.info("enqueue-threads-text: post de texto enfileirado", {
          socialAccountId: account.id,
          status,
        });
      } catch (error) {
        skipped++;
        logger.error("enqueue-threads-text: falha ao processar conta", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const result = { disabled: false, accountsProcessed: accounts.length, enqueued, skipped };
    logger.info("enqueue-threads-text: concluído", result);
    return result;
  },
});
