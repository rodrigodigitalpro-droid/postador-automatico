// ============================================================
// W-61 — janela temporal e comparação do /insights (módulo puro, testável).
//
// Antes a página buscava TODAS as publicações publicadas, sem janela, e
// agregava tudo em JS: o número crescia para sempre e não dizia se o mês
// estava melhor ou pior. Agora o cliente escolhe ?p=7|30|90|all (padrão 30);
// a query traz desde (agora - 2×janela) para ter também o período ANTERIOR,
// e a página mostra a variação % de posts, alcance e engajamento médio.
// ============================================================

export const INSIGHTS_PERIODS = ['7', '30', '90', 'all'] as const;
export type InsightsPeriod = (typeof INSIGHTS_PERIODS)[number];
export const DEFAULT_INSIGHTS_PERIOD: InsightsPeriod = '30';

export const PERIOD_LABEL: Record<InsightsPeriod, string> = {
  '7': '7 dias',
  '30': '30 dias',
  '90': '90 dias',
  all: 'Tudo',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Lê o ?p= da URL; qualquer valor desconhecido cai no padrão (30). */
export function parsePeriod(raw: string | string[] | undefined | null): InsightsPeriod {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (INSIGHTS_PERIODS as readonly string[]).includes(v ?? '')
    ? (v as InsightsPeriod)
    : DEFAULT_INSIGHTS_PERIOD;
}

export type PeriodBounds = {
  /** Início do período atual (inclusivo); null = sem janela ("all"). */
  since: Date | null;
  /** Início do período anterior (= since - janela); é o filtro da query. */
  prevSince: Date | null;
};

export function periodBounds(p: InsightsPeriod, now: Date): PeriodBounds {
  if (p === 'all') return { since: null, prevSince: null };
  const ms = Number(p) * DAY_MS;
  return {
    since: new Date(now.getTime() - ms),
    prevSince: new Date(now.getTime() - 2 * ms),
  };
}

/**
 * Separa as linhas em período atual [since, now] e anterior [prevSince, since).
 * "all" = tudo no atual e nada no anterior (sem comparação). Linhas sem data
 * (publishedAt null) só entram no "all" — não dá para situá-las numa janela.
 */
export function splitWindows<T extends { publishedAt: Date | null }>(
  rows: T[],
  p: InsightsPeriod,
  now: Date,
): { current: T[]; previous: T[] } {
  const { since, prevSince } = periodBounds(p, now);
  if (!since || !prevSince) return { current: [...rows], previous: [] };
  const current: T[] = [];
  const previous: T[] = [];
  const sinceMs = since.getTime();
  const prevMs = prevSince.getTime();
  for (const r of rows) {
    if (!r.publishedAt) continue;
    const t = new Date(r.publishedAt).getTime();
    if (t >= sinceMs) current.push(r);
    else if (t >= prevMs) previous.push(r);
  }
  return { current, previous };
}

/**
 * Variação relativa do atual sobre o anterior (0.25 = +25%). null quando não
 * há base de comparação (anterior ausente ou zero) — sem "+∞%" enganoso.
 */
export function delta(current: number | null, previous: number | null): number | null {
  if (current == null || previous == null || previous === 0) return null;
  return (current - previous) / previous;
}

/** Rótulo do badge de variação: "+12%", "−8%", "0%". */
export function formatDelta(d: number | null): string | null {
  if (d == null || !Number.isFinite(d)) return null;
  const v = Math.round(d * 100);
  if (v === 0) return '0%';
  return v > 0 ? `+${v}%` : `−${Math.abs(v)}%`;
}
