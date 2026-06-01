// trigger/collect-insights.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, gte, isNotNull, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts } from "../src/db/schema.js";
import { fetchMediaInsights, computeEngagementRate } from "../src/intelligence/post-insights.js";
import { decryptToken } from "../src/crypto/token-crypto.js";

const BATCH_LIMIT = 40;
/** Janela de coleta: posts publicados nos últimos N dias (engajamento ainda cresce). */
const COLLECT_WINDOW_DAYS = 30;

/**
 * collect-insights — Fase 3: coleta métricas de performance das publicações.
 *
 * Agendada (a cada 6h). Também disparável manualmente.
 *
 * Seleciona publicações status='published' COM platformMediaId, publicadas nos
 * últimos 30 dias, e atualiza reach/likes/comments/saves/shares + engagementRate.
 * Erros são isolados POR ITEM (uma falha não derruba o lote). O token é lido do
 * banco (cifrado em repouso) e NUNCA é logado.
 *
 * Returns: { collected, failed }
 */
export const collectInsightsTask = schedules.task({
  id: "collect-insights",
  cron: "0 */6 * * *",
  run: async () => {
    const cutoff = new Date(
      Date.now() - COLLECT_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );

    const rows = await db
      .select()
      .from(publications)
      .where(
        and(
          eq(publications.status, "published"),
          isNotNull(publications.platformMediaId),
          gte(publications.publishedAt, cutoff)
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(BATCH_LIMIT);

    logger.info("collect-insights: lote selecionado", { count: rows.length });

    let collected = 0;
    let failed = 0;

    for (const pub of rows) {
      try {
        const [account] = await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, pub.socialAccountId))
          .limit(1);

        if (!account) {
          throw new Error(`conta social ${pub.socialAccountId} não encontrada`);
        }

        const token = decryptToken(account.accessToken);
        const metrics = await fetchMediaInsights(pub.platformMediaId!, token);
        const engagementRate = computeEngagementRate(metrics);

        await db
          .update(publications)
          .set({
            reach: metrics.reach,
            impressions: metrics.impressions,
            likes: metrics.likes,
            comments: metrics.comments,
            saves: metrics.saves,
            shares: metrics.shares,
            engagementRate,
            metricsCollectedAt: new Date(),
          })
          .where(eq(publications.id, pub.id));

        collected++;
        logger.info("collect-insights: métricas coletadas", {
          publicationId: pub.id,
          reach: metrics.reach,
          engagementRate,
        });
      } catch (error) {
        failed++;
        logger.error("collect-insights: falha ao coletar", {
          publicationId: pub.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const result = { collected, failed };
    logger.info("collect-insights: concluído", result);
    return result;
  },
});
