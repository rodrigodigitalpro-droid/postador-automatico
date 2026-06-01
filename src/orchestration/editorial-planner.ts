/**
 * editorial-planner — Planejador editorial (Fase 1B "Estrategista Digital").
 *
 * Função PURA e testável: a partir da estratégia de marca ativa, escolhe qual
 * PILAR + ETAPA DE FUNIL + INTENÇÃO um post deve servir, alinhado ao objetivo
 * da marca. Não toca no banco nem chama a IA.
 */

/**
 * Contrato da Estratégia — espelha EXATAMENTE web/lib/strategy-synth.ts (Fase 1A).
 * NÃO altere sem sincronizar com a web (fonte canônica do shape).
 */
export type Strategy = {
  positioning: string;
  objective: string;
  metric: string;
  offer: { what: string; monetization: string; ticket?: string };
  icp: { who: string; pains: string; desires: string; transformation: string };
  pillars: { name: string; description: string }[];
  funnelMix: { topo: number; meio: number; fundo: number };
  voice: { tone: string; dos: string[]; donts: string[] };
  kpis: string[];
};

export type FunnelStage = "topo" | "meio" | "fundo";

export type EditorialPick = {
  pillar: string;
  stage: FunnelStage;
  intent: string;
};

/** Mapa etapa → intenção editorial coerente com a fase do funil. */
const STAGE_INTENT: Record<FunnelStage, string> = {
  topo: "autoridade/valor educacional",
  meio: "conexão / prova social / quebra de objeção",
  fundo: "oferta com CTA direto",
};

export interface PickEditorialOptions {
  /** RNG injetável para testes determinísticos (default Math.random). */
  rng?: () => number;
  /** Se possível, evita repetir este pilar (continuidade/variedade). */
  avoidPillar?: string;
}

/**
 * Escolhe a etapa do funil por probabilidade ponderada pelo `funnelMix`.
 * Os três valores são tratados como PESOS (normalizados), não exigindo soma 100.
 * Se a soma for <= 0 (mix inválido), cai em 'topo' como default seguro.
 */
function pickStage(mix: Strategy["funnelMix"], r: number): FunnelStage {
  const topo = Math.max(0, mix.topo || 0);
  const meio = Math.max(0, mix.meio || 0);
  const fundo = Math.max(0, mix.fundo || 0);
  const total = topo + meio + fundo;

  if (total <= 0) return "topo";

  // r em [0,1); mapeia para a faixa cumulativa dos pesos normalizados.
  const point = r * total;
  if (point < topo) return "topo";
  if (point < topo + meio) return "meio";
  return "fundo";
}

/**
 * Escolhe um pilar aleatório. Quando `avoidPillar` é informado e há ao menos
 * uma alternativa, evita repetir esse pilar.
 */
function pickPillar(
  pillars: Strategy["pillars"],
  r: number,
  avoidPillar?: string
): string {
  const names = pillars.map((p) => p.name);

  // Sem pilares: fallback neutro (não deveria ocorrer — schema exige >= 1).
  if (names.length === 0) return "geral";

  const candidates =
    avoidPillar && names.some((n) => n !== avoidPillar)
      ? names.filter((n) => n !== avoidPillar)
      : names;

  const idx = Math.min(candidates.length - 1, Math.floor(r * candidates.length));
  return candidates[idx];
}

/**
 * Decide o assignment editorial de um post: pilar, etapa de funil e intenção.
 *
 * - A ETAPA é escolhida por probabilidade ponderada pelo `funnelMix`.
 * - O PILAR é escolhido aleatoriamente (respeitando `avoidPillar` quando possível).
 * - A INTENÇÃO é derivada da etapa (mapa fixo, coerente com a fase do funil).
 *
 * `rng` permite testes determinísticos; cada decisão consome um valor de `rng`.
 */
export function pickEditorial(
  strategy: Strategy,
  opts: PickEditorialOptions = {}
): EditorialPick {
  const rng = opts.rng ?? Math.random;

  const stage = pickStage(strategy.funnelMix, rng());
  const pillar = pickPillar(strategy.pillars, rng(), opts.avoidPillar);
  const intent = STAGE_INTENT[stage];

  return { pillar, stage, intent };
}
