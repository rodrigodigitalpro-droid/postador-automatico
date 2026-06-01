/**
 * performance-loader — carrega o histórico de publicações com métricas de uma
 * conta social e computa o PerformanceProfile (Fase 3). A leitura do banco fica
 * aqui (mockável); a análise é a função PURA computePerformanceProfile.
 *
 * Nunca lança: em qualquer erro de banco devolve null (fallback gracioso — a
 * geração segue sem realimentação de performance).
 */
import { and, eq, desc } from "drizzle-orm";
import { db } from "../db/client.js";
import { publications } from "../db/schema.js";
import {
  computePerformanceProfile,
  type PerformanceProfile,
  type PostPerformance,
} from "../intelligence/performance-analyzer.js";

/** Quantas publicações recentes considerar na análise por conta. */
const ANALYSIS_WINDOW = 60;

/**
 * Carrega as publicações publicadas da conta (com atribuição + métricas) e
 * devolve o perfil de performance, ou null se não houver sinal suficiente.
 */
export async function loadPerformanceProfile(
  socialAccountId: string
): Promise<PerformanceProfile | null> {
  try {
    const rows = await db
      .select({
        pillar: publications.pillar,
        stage: publications.funnelStage,
        format: publications.format,
        reach: publications.reach,
        likes: publications.likes,
        comments: publications.comments,
        saves: publications.saves,
        shares: publications.shares,
      })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.status, "published")
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(ANALYSIS_WINDOW);

    const posts: PostPerformance[] = rows.map((r) => ({
      pillar: r.pillar,
      stage: r.stage,
      format: r.format,
      reach: r.reach,
      likes: r.likes,
      comments: r.comments,
      saves: r.saves,
      shares: r.shares,
    }));

    const profile = computePerformanceProfile(posts);
    return profile.totalAnalyzed > 0 ? profile : null;
  } catch {
    return null;
  }
}
