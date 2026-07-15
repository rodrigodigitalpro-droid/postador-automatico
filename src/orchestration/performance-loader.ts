/**
 * performance-loader — carrega o histórico de publicações com métricas de uma
 * conta social e computa o PerformanceProfile (Fase 3). A leitura do banco fica
 * aqui (mockável); a análise é a função PURA computePerformanceProfile.
 *
 * Nunca lança: em qualquer erro de banco devolve null (fallback gracioso — a
 * geração segue sem realimentação de performance).
 */
import { and, eq, desc, gt, isNotNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { publications } from "../db/schema.js";
import {
  computePerformanceProfile,
  type PerformanceProfile,
  type PostPerformance,
} from "../intelligence/performance-analyzer.js";
import {
  pickThreadsWinnersAndLosers,
  formatThreadsPerformanceForPrompt,
  THREADS_PERF_SAMPLE_LIMIT,
  type ThreadsTextPerfPost,
} from "../intelligence/threads-performance.js";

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

/** M-135 — bloco de prompt + ganchos vencedores (pro anti-clone do caller). */
export interface ThreadsTextPerformance {
  /** Bloco <threads_performance> pronto pro systemPrompt. */
  block: string;
  /** Legendas COMPLETAS dos vencedores — alvo da guarda anti-clone. */
  winnerCaptions: string[];
}

/**
 * M-135 — carrega os últimos textos PUBLICADOS da conta com métrica real
 * (coletada pelo collect-insights) e devolve o bloco <threads_performance>
 * pronto pro prompt + os vencedores — ou null (amostra insuficiente / erro de
 * banco). NUNCA lança: o loop de aprendizado é bônus, não dependência do cron.
 * A análise é PURA em src/intelligence/threads-performance.ts (mesmo split
 * deste arquivo). Exige reach > 0 (review M-135): sem denominador real,
 * computeEngagementRate degenera em 1.0 (likes/likes) e um post com views
 * FALTANDO viraria "TOP PERFORMER (100.0%)" fabricado por dado ausente.
 */
export async function loadThreadsTextPerformance(
  socialAccountId: string
): Promise<ThreadsTextPerformance | null> {
  try {
    const rows = await db
      .select({
        caption: publications.caption,
        engagementRate: publications.engagementRate,
      })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.format, "text"),
          eq(publications.status, "published"),
          isNotNull(publications.engagementRate),
          gt(publications.reach, 0)
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(THREADS_PERF_SAMPLE_LIMIT);

    const posts: ThreadsTextPerfPost[] = rows
      .filter((r) => typeof r.engagementRate === "number")
      .map((r) => ({
        caption: r.caption ?? "",
        engagementRate: r.engagementRate as number,
      }));

    const split = pickThreadsWinnersAndLosers(posts);
    if (!split) return null;
    return {
      block: formatThreadsPerformanceForPrompt(split),
      winnerCaptions: split.winners.map((w) => w.caption),
    };
  } catch {
    return null;
  }
}
