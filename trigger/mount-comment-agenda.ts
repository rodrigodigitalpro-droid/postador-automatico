// trigger/mount-comment-agenda.ts
//
// M-182 — TAREFA DIÁRIA: MONTAGEM DA PAUTA DE COMENTÁRIOS.
//
// DOUTRINA (mandato do fundador): o motor sugere, o humano comenta — automação
// de comentário em post de terceiro É PROIBIDA pela Meta e é gatilho de
// shadowban. Esta task existe para dar a alavanca SEM o risco: busca posts em
// alta do nicho em 2 fontes (IG business_discovery + X via fxtwitter), gera
// rascunhos com a voz da marca, e entrega a lista ao fundador comentar
// MANUALMENTE. Nada publica sozinho, nunca.
//
// MOLDE: segue discover-viral-clips.ts — mesma estrutura de:
//   1. kill-switch de env
//   2. fetch multi-fonte com falha isolada por item
//   3. dedup por sourceUrl contra o que já existe no banco
//   4. geração de rascunho por item (skip → não insere)
//   5. INSERT em lote com onConflictDoNothing
//   6. expiração de itens 'new' com mais de 3 dias
//
// AGENDAMENTO: cron 1x/dia às 10:00 UTC (07:00 BRT) — após o pico de posts
// matinais do nicho e antes do horário de uso do painel.
//
// KILL-SWITCH: env COMMENT_AGENDA=0 desliga a task completamente (default on).
//
// ENVS NOVAS:
//   COMMENT_AGENDA              — on/off/1/0/true/false (default on)
//   COMMENT_AGENDA_MAX          — máx. itens na pauta por run (default 10)
//   COMMENT_AGENDA_IG_PROFILES  — CSV de @handles IG (ex: "@rowancheung")
//   COMMENT_AGENDA_X_PROFILES   — CSV de @handles X (padrão: DEFAULT_X_WATCHLIST)
//   COMMENT_AGENDA_X_MIN_VIEWS  — piso de views X (default 15000)
//   COMMENT_AGENDA_X_MIN_LIKES  — piso de likes X (default 300)
//   COMMENT_AGENDA_IG_MIN_LIKES — piso de curtidas IG (default 200)
//   COMMENT_AGENDA_IG_WINDOW_HOURS — janela IG em horas (default 48)
//   COMMENT_AGENDA_IG_MAX_PER_PROFILE — máx. posts IG por perfil (default 6)

import { task, logger } from "@trigger.dev/sdk";
import { and, eq, lt, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts, commentDrafts } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { envFlag, envInt } from "../src/config/env.js";
import { fetchIgCommentTargets } from "../src/intelligence/ig-comment-targets.js";
import {
  fetchXAgendaCandidates,
  DEFAULT_X_WATCHLIST,
} from "../src/intelligence/x-watchlist.js";
import {
  generateCommentDraft,
  type CommentDraftInput,
} from "../src/engagement/comment-draft-writer.js";
import { loadActiveStrategy } from "../src/orchestration/strategy-loader.js";
import { parseCsvEnv } from "../src/intelligence/viral-radar.js";

/** Janela de expiração: itens 'new' com mais de N dias viram 'expired'. */
const EXPIRY_DAYS = 3;

/**
 * mount-comment-agenda — M-182: pauta diária de comentários.
 *
 * Fluxo:
 *   1. Busca fontes (IG + X) em paralelo pra conta do radar (VIRAL_RADAR_USER_ID)
 *   2. Dedup por sourceUrl contra comment_drafts existentes (qualquer status)
 *   3. Ordena por engajamento, corta no teto COMMENT_AGENDA_MAX
 *   4. Gera rascunho pra cada item (skip ou unavailable → não insere)
 *   5. INSERT em comment_drafts status 'new' (onConflictDoNothing)
 *   6. Expira itens 'new' com mais de 3 dias (comentar em post velho não rende)
 *
 * Returns: { enabled, igFound, xFound, drafted, skipped, expired }
 */
// M-182b — SEM CRON PRÓPRIO, DE PROPÓSITO: o plano do Trigger tem teto de 10
// schedules e ele já estava cheio (o deploy falhou com "10/10 schedules"). Em
// vez de comprar limite, a pauta é DISPARADA no fim do discover-viral-clips,
// que já roda 07:00 UTC — mesma janela matinal, mesma conta (o dono do radar),
// mesma natureza (descoberta). Custo: zero cron novo. Se um dia sobrar cota e
// fizer sentido desacoplar os horários, é só voltar a schedules.task com
// cron "0 10 * * *".
export const mountCommentAgendaTask = task({
  id: "mount-comment-agenda",
  run: async () => {
    // ── Kill-switch (COMMENT_AGENDA=0 desliga completamente) ──
    if (!envFlag("COMMENT_AGENDA", true)) {
      logger.info(
        "[comment-agenda] M-182: COMMENT_AGENDA=0 — pauta desligada (no-op)"
      );
      return { enabled: false, igFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    const userId = process.env.VIRAL_RADAR_USER_ID?.trim();
    if (!userId) {
      logger.info(
        "[comment-agenda] M-182: VIRAL_RADAR_USER_ID ausente — pauta desligada (no-op)"
      );
      return { enabled: false, igFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    // ── Resolve a conta IG ativa do usuário ──
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, "instagram"),
          eq(socialAccounts.isActive, true)
        )
      )
      .limit(1);

    if (!account) {
      logger.info(
        "[comment-agenda] M-182: sem conta Instagram ativa — pauta desligada (no-op)"
      );
      return { enabled: false, igFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    const accessToken = decryptToken(account.accessToken);
    const igUserId = account.platformAccountId;
    const niche = account.nicho ?? "inteligência artificial";

    // ── Carrega estratégia de marca (voz da conta para o gerador) ──
    const strategy = await loadActiveStrategy(userId);

    // ── 1. FETCH das fontes (falha isolada por fonte, já tratada internamente) ──

    // Fonte IG: COMMENT_AGENDA_IG_PROFILES (CSV de @). Vazia → fonte não roda.
    const igProfilesEnv = (process.env.COMMENT_AGENDA_IG_PROFILES ?? "").trim();
    let igTargets: Awaited<ReturnType<typeof fetchIgCommentTargets>> = [];
    if (igProfilesEnv) {
      const igHandles = parseCsvEnv(igProfilesEnv, []);
      if (igHandles.length > 0) {
        try {
          igTargets = await fetchIgCommentTargets({
            igUserId,
            accessToken,
            usernames: igHandles,
          });
        } catch (err) {
          // Falha da fonte IG não derruba o run (segue com X).
          logger.warn("[comment-agenda] M-182: fonte IG falhou — seguindo com X", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        logger.info(
          "[comment-agenda] M-182: COMMENT_AGENDA_IG_PROFILES vazio — fonte IG não roda"
        );
      }
    } else {
      logger.info(
        "[comment-agenda] M-182: COMMENT_AGENDA_IG_PROFILES ausente — fonte IG não roda"
      );
    }

    // Fonte X: COMMENT_AGENDA_X_PROFILES (default = DEFAULT_X_WATCHLIST).
    const xHandles = parseCsvEnv(
      process.env.COMMENT_AGENDA_X_PROFILES,
      DEFAULT_X_WATCHLIST
    );
    let xCandidates: Awaited<ReturnType<typeof fetchXAgendaCandidates>> = [];
    try {
      xCandidates = await fetchXAgendaCandidates({ handles: xHandles });
    } catch (err) {
      logger.warn("[comment-agenda] M-182: fonte X falhou — seguindo só com IG", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const igFound = igTargets.length;
    const xFound = xCandidates.length;
    logger.info("[comment-agenda] M-182: fontes coletadas", { igFound, xFound });

    // ── 2. DEDUP por sourceUrl contra o que já existe na tabela ──
    const existingRows = await db
      .select({ sourceUrl: commentDrafts.sourceUrl })
      .from(commentDrafts)
      .where(eq(commentDrafts.userId, userId));
    const knownUrls = new Set(existingRows.map((r) => r.sourceUrl));

    // Combina e converte para shape comum (sourceUrl, author, title, etc.)
    type AgendaItem = {
      sourceUrl: string;
      author: string;
      title: string | null;
      likes: number;
      comments: number;
      thumbnailUrl: string | null;
      platform: "instagram" | "x" | "x-text";
    };

    const combined: AgendaItem[] = [
      ...igTargets.map((t) => ({
        sourceUrl: t.sourceUrl,
        author: t.author,
        title: t.title,
        likes: t.likes,
        comments: t.comments,
        thumbnailUrl: t.thumbnailUrl,
        platform: "instagram" as const,
      })),
      ...xCandidates.map((c) => ({
        sourceUrl: c.sourceUrl,
        author: c.author ?? "",
        title: c.title,
        likes: typeof c.score === "number" ? c.score : 0,
        comments: 0,
        thumbnailUrl: c.thumbnailUrl ?? null,
        platform: (c.sourcePlatform === "x-text" ? "x-text" : "x") as "x" | "x-text",
      })),
    ];

    // Remove URLs já conhecidas (qualquer status — não re-sugerir o que já foi processado).
    const fresh = combined.filter((item) => !knownUrls.has(item.sourceUrl));

    // Ordena por engajamento (likes + comments), maior primeiro.
    fresh.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));

    // Corta no teto da pauta.
    const maxItems = envInt("COMMENT_AGENDA_MAX", 10);
    const candidates = fresh.slice(0, maxItems);

    logger.info("[comment-agenda] M-182: candidatos após dedup e teto", {
      total: combined.length,
      fresh: fresh.length,
      candidates: candidates.length,
    });

    // ── 3. GERA rascunho e insere (try/catch POR ITEM) ──
    let drafted = 0;
    let skipped = 0;

    for (const item of candidates) {
      try {
        const draftInput: CommentDraftInput = {
          postTitle: item.title,
          postUrl: item.sourceUrl,
          postAuthor: item.author,
          platform: item.platform,
          niche,
          strategy,
        };

        const result = await generateCommentDraft(draftInput);

        if (result.kind !== "draft") {
          // skip = modelo decidiu que não há gancho; unavailable = infra caiu.
          skipped++;
          logger.info("[comment-agenda] M-182: rascunho omitido", {
            kind: result.kind,
            sourceUrl: item.sourceUrl,
          });
          continue;
        }

        await db
          .insert(commentDrafts)
          .values({
            userId,
            socialAccountId: account.id,
            sourcePlatform: item.platform,
            sourceUrl: item.sourceUrl,
            sourceAuthor: item.author,
            sourceTitle: item.title,
            sourceLikes: item.likes,
            sourceComments: item.comments,
            thumbnailUrl: item.thumbnailUrl,
            commentDraft: result.text,
            status: "new",
          })
          // Dedup no banco: corrida entre runs ou entrada manual vira no-op.
          .onConflictDoNothing();

        drafted++;
        logger.info("[comment-agenda] M-182: rascunho inserido", {
          sourceUrl: item.sourceUrl,
          author: item.author,
        });
      } catch (err) {
        // Uma falha não derruba o lote (doutrina: try/catch POR ITEM).
        skipped++;
        logger.warn("[comment-agenda] M-182: item falhou — pulando", {
          sourceUrl: item.sourceUrl,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 4. EXPIRAÇÃO: itens 'new' com mais de 3 dias viram 'expired' ──
    // Comentar em post com mais de 3 dias não rende (algoritmo penaliza).
    let expired = 0;
    try {
      const expiryThreshold = new Date(
        Date.now() - EXPIRY_DAYS * 24 * 3_600_000
      );

      // Busca os IDs a expirar (só 'new' antigos).
      const toExpire = await db
        .select({ id: commentDrafts.id })
        .from(commentDrafts)
        .where(
          and(
            eq(commentDrafts.userId, userId),
            eq(commentDrafts.status, "new"),
            lt(commentDrafts.discoveredAt, expiryThreshold)
          )
        );

      for (const row of toExpire) {
        await db
          .update(commentDrafts)
          .set({ status: "expired" })
          .where(eq(commentDrafts.id, row.id));
        expired++;
      }

      if (expired > 0) {
        logger.info("[comment-agenda] M-182: itens expirados", { expired });
      }
    } catch (err) {
      // Expiração é limpeza — falha aqui não invalida os rascunhos inseridos.
      logger.warn("[comment-agenda] M-182: expiração falhou (não crítico)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const result = {
      enabled: true,
      igFound,
      xFound,
      drafted,
      skipped,
      expired,
    };
    logger.info("[comment-agenda] M-182: concluído", result);
    return result;
  },
});
