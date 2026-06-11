/**
 * performance-analyzer — Análise de performance (Fase 3 "Estrategista Digital").
 *
 * Função PURA e testável: a partir das publicações já publicadas (com métricas
 * coletadas e atribuição editorial), calcula o que está funcionando — por pilar,
 * por formato e por etapa de funil — e deriva PESOS DE PILAR para realimentar o
 * editorial-planner (o estrategista passa a privilegiar o que performa melhor).
 *
 * Não toca no banco nem na rede. O carregamento das linhas fica em
 * performance-loader.ts.
 */

/** Uma publicação publicada com atribuição + métricas (entrada da análise). */
export interface PostPerformance {
  pillar: string | null;
  stage: string | null;
  format: string | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
}

/** Estatística agregada de um segmento (pilar/formato/etapa). */
export interface SegmentStat {
  key: string;
  posts: number;
  avgEngagementRate: number; // média das taxas por post
  avgReach: number;
  totalInteractions: number;
}

export interface PerformanceProfile {
  totalAnalyzed: number;
  byPillar: SegmentStat[];
  byFormat: SegmentStat[];
  byStage: SegmentStat[];
  /** Pilares ordenados do melhor ao pior por taxa média de engajamento. */
  topPillars: string[];
  /** Formatos ordenados do melhor ao pior. */
  topFormats: string[];
  /**
   * Pesos relativos por pilar (>0), normalizados em torno de 1.0. Pilares sem
   * dados não aparecem (o planner usa peso neutro para eles).
   */
  pillarWeights: Record<string, number>;
}

const EMPTY_PROFILE: PerformanceProfile = {
  totalAnalyzed: 0,
  byPillar: [],
  byFormat: [],
  byStage: [],
  topPillars: [],
  topFormats: [],
  pillarWeights: {},
};

function interactions(p: PostPerformance): number {
  return (p.likes ?? 0) + (p.comments ?? 0) + (p.saves ?? 0) + (p.shares ?? 0);
}

function engagementRate(p: PostPerformance): number {
  const inter = interactions(p);
  const denom = p.reach && p.reach > 0 ? p.reach : Math.max(inter, 1);
  return inter / denom;
}

/** Agrupa por uma chave e calcula estatística por segmento. */
function aggregateBy(
  posts: PostPerformance[],
  keyOf: (p: PostPerformance) => string | null
): SegmentStat[] {
  const groups = new Map<string, PostPerformance[]>();
  for (const p of posts) {
    const key = keyOf(p);
    if (!key) continue;
    const arr = groups.get(key) ?? [];
    arr.push(p);
    groups.set(key, arr);
  }

  const stats: SegmentStat[] = [];
  for (const [key, arr] of groups) {
    const rates = arr.map(engagementRate);
    const reaches = arr.map((p) => p.reach ?? 0);
    stats.push({
      key,
      posts: arr.length,
      avgEngagementRate: avg(rates),
      avgReach: avg(reaches),
      totalInteractions: arr.reduce((s, p) => s + interactions(p), 0),
    });
  }

  // Ordena do melhor ao pior por taxa de engajamento média.
  stats.sort((a, b) => b.avgEngagementRate - a.avgEngagementRate);
  return stats;
}

function avg(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

/**
 * Deriva pesos de pilar a partir das estatísticas. O peso é a razão entre a
 * taxa média do pilar e a taxa média global, suavizada e limitada a [0.5, 2.0]
 * para evitar que o planner colapse em um único pilar (mantém variedade).
 */
function derivePillarWeights(
  byPillar: SegmentStat[],
  globalAvgRate: number
): Record<string, number> {
  const weights: Record<string, number> = {};
  if (globalAvgRate <= 0) return weights;

  for (const stat of byPillar) {
    const ratio = stat.avgEngagementRate / globalAvgRate;
    // Suavização: puxa em direção a 1.0 (50% sinal, 50% neutro).
    const smoothed = 0.5 + 0.5 * ratio;
    weights[stat.key] = Math.min(2.0, Math.max(0.5, smoothed));
  }

  return weights;
}

/**
 * Calcula o perfil de performance a partir das publicações analisáveis.
 *
 * Uma publicação é "analisável" se tem AO MENOS uma métrica de interação ou
 * reach conhecida (do contrário não há sinal). Posts sem atribuição de pilar
 * ainda contam para formato/etapa, mas não para pesos de pilar.
 */
/**
 * Formata o perfil como bloco <performance_pulse> para o prompt de geração —
 * o estrategista DIZ ao gerador o que está funcionando NESTA conta (dados
 * reais, não achismo). PURA. Retorna "" quando o sinal é fraco demais
 * (menos de 5 posts analisados ou um único formato) para não enviesar com ruído.
 */
export function formatPerformanceForPrompt(
  profile: PerformanceProfile
): string {
  if (profile.totalAnalyzed < 5 || profile.byFormat.length < 2) return "";

  const fmt = (s: SegmentStat) =>
    `${s.key} ${(s.avgEngagementRate * 100).toFixed(1)}% (${s.posts} posts)`;
  const formats = profile.byFormat.map(fmt).join(" > ");
  const pillars = profile.byPillar.slice(0, 3).map(fmt).join(" > ");

  return `<performance_pulse>
REAL engagement data for THIS account (last ${profile.totalAnalyzed} published posts — not industry averages):
- Formats ranked by avg engagement: ${formats}
${pillars ? `- Top pillars: ${pillars}` : ""}
Lean toward the top-performing format when it genuinely fits today's idea — but NEVER use the same format three days in a row (variety protects reach). This data updates continuously; what works wins more slots.
</performance_pulse>`;
}

export function computePerformanceProfile(
  posts: PostPerformance[]
): PerformanceProfile {
  const analyzable = posts.filter(
    (p) =>
      p.reach != null ||
      p.likes != null ||
      p.comments != null ||
      p.saves != null ||
      p.shares != null
  );

  if (analyzable.length === 0) return EMPTY_PROFILE;

  const byPillar = aggregateBy(analyzable, (p) => p.pillar);
  const byFormat = aggregateBy(analyzable, (p) => p.format);
  const byStage = aggregateBy(analyzable, (p) => p.stage);

  const globalAvgRate = avg(analyzable.map(engagementRate));

  return {
    totalAnalyzed: analyzable.length,
    byPillar,
    byFormat,
    byStage,
    topPillars: byPillar.map((s) => s.key),
    topFormats: byFormat.map((s) => s.key),
    pillarWeights: derivePillarWeights(byPillar, globalAvgRate),
  };
}
