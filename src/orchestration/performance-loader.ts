/**
 * performance-loader — carrega o histórico de publicações com métricas de uma
 * conta social e computa o PerformanceProfile (Fase 3). A leitura do banco fica
 * aqui (mockável); a análise é a função PURA computePerformanceProfile.
 *
 * Nunca lança: em qualquer erro de banco devolve null (fallback gracioso — a
 * geração segue sem realimentação de performance).
 */
import { and, eq, desc, gt, isNotNull, ne } from "drizzle-orm";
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
import {
  detectOutlierTemplate,
  formatSeriesDirective,
  hasEpisodeMarker,
} from "../intelligence/outlier-series.js";
import { isClicheOpener } from "../generation/anti-slop-guard.js";
import {
  tallyCtaArms,
  type CtaArmStats,
} from "../intelligence/cta-bandit.js";
import {
  buildFirstComment,
  firstCommentEnabled,
} from "../publish/first-comment.js";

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

/** Amostra da mecânica de série: últimos N posts VISUAIS publicados. */
const SERIES_SAMPLE_LIMIT = 30;

/**
 * M-141 — carrega os últimos posts visuais PUBLICADOS com alcance medido e
 * devolve a diretiva <series_directive> quando existe um outlier ≥3x a mediana
 * da conta — ou null (sem amostra / sem outlier / erro de banco). NUNCA lança:
 * a série é bônus, não dependência da geração. Detecção PURA em
 * src/intelligence/outlier-series.ts. Exige reach > 0 (mesma régua de
 * honestidade do loadThreadsTextPerformance: sem denominador real, sem sinal).
 */
/** review M-141 — post precisa de ≥48h de acumulação antes de entrar na
 *  amostra (comparar alcance de 2h com alcance de 2 semanas fabrica ratio). */
const SERIES_MIN_AGE_MS = 48 * 60 * 60 * 1000;

export async function loadOutlierSeries(
  socialAccountId: string
): Promise<string | null> {
  try {
    const rows = await db
      .select({
        caption: publications.caption,
        format: publications.format,
        pillar: publications.pillar,
        reach: publications.reach,
        publishedAt: publications.publishedAt,
      })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.status, "published"),
          // review M-141 — 'text' filtrado no SQL (filtrar depois do LIMIT
          // diluía a amostra visual com posts do Threads).
          ne(publications.format, "text"),
          isNotNull(publications.reach),
          gt(publications.reach, 0)
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(SERIES_SAMPLE_LIMIT);

    if (rows.length === 0) return null;

    // review M-141 — COOLDOWN: o post visual mais recente já é episódio de
    // série → pausa a diretiva um ciclo (série alternada, nunca feed 100%
    // série nem numeração duplicada colada).
    const latestHook =
      (rows[0].caption ?? "").split("\n").map((l) => l.trim()).find(Boolean) ??
      "";
    if (hasEpisodeMarker(latestHook)) return null;

    // Amostra honesta: só posts com ≥48h de acumulação de alcance.
    const cutoff = Date.now() - SERIES_MIN_AGE_MS;
    const sample = rows.filter(
      (r) => r.publishedAt && r.publishedAt.getTime() <= cutoff
    );

    const template = detectOutlierTemplate(sample);
    if (!template) return null;
    // review M-141 — gancho LEGADO que hoje seria violação dura de abertura
    // (ex.: "segredo que ninguém conta", banido pelo cérebro viral) nunca
    // vira template — senão a série replicaria estrutura hoje proibida.
    if (isClicheOpener(template.hook)) return null;
    return formatSeriesDirective(template);
  } catch {
    return null;
  }
}

/** M-228 — amostra do bandit de CTA: últimos N posts publicados com métrica. */
const CTA_BANDIT_SAMPLE_LIMIT = 60;

/**
 * M-228 — contagens de sucesso/fracasso por tipo de CTA da conta, montadas
 * das publicações recentes com classifyCta(caption) (sem coluna nova). O
 * primeiro comentário próprio (M-227) não é gravado por post: com a flag
 * FIRST_COMMENT ligada, assume-se que saiu quando buildFirstComment(caption)
 * não é null (mesma regra do publish) e desconta 1. NUNCA lança: erro de
 * banco → null (o chamador segue sem bandit).
 */
export async function loadCtaArmStats(
  socialAccountId: string,
  now: Date = new Date()
): Promise<CtaArmStats | null> {
  try {
    const rows = await db
      .select({
        caption: publications.caption,
        comments: publications.comments,
        publishedAt: publications.publishedAt,
      })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.status, "published"),
          isNotNull(publications.comments)
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(CTA_BANDIT_SAMPLE_LIMIT);

    const comPrimeiroComentario = firstCommentEnabled();
    return tallyCtaArms(
      rows.map((r) => ({
        caption: r.caption,
        comments: r.comments,
        publishedAt: r.publishedAt,
        ownFirstComment:
          comPrimeiroComentario && buildFirstComment(r.caption) !== null,
      })),
      now
    );
  } catch {
    return null;
  }
}
