// ============================================================
// W-65 — teto diário de generateStrategy (módulo puro, testável).
//
// Cada síntese da estratégia chama o Gemini (custo real por chamada) e o
// paywall do W-46 só barra quem não tem acesso: um assinante podia clicar
// "gerar" sem fim. Agora cada usuário tem até N gerações por janela móvel de
// 24 h (brand_strategies.gen_count / gen_window_start, migração 0022).
//
// A reserva em produção é um UPDATE atômico no Postgres (ver
// app/(dashboard)/strategy/actions.ts) com a MESMA regra de nextGenState:
// janela nula ou vencida → recomeça em 1; senão soma 1 se ainda couber.
// ============================================================

export const STRATEGY_DAILY_LIMIT_DEFAULT = 5;

/** Janela do teto: 1 dia (o SQL usa interval '1 day'). */
export const STRATEGY_GEN_WINDOW_MS = 24 * 60 * 60 * 1000;

export const STRATEGY_LIMIT_MESSAGE =
  'Você atingiu o limite diário de gerações de estratégia. Tente de novo amanhã ou edite a estratégia manualmente.';

/**
 * Lê STRATEGY_DAILY_LIMIT: inteiro >= 1; ausente, vazio ou inválido cai no
 * padrão (5). Nunca devolve 0/negativo (isso travaria a geração para todos).
 */
export function parseStrategyDailyLimit(raw: string | undefined | null): number {
  const v = (raw ?? '').trim();
  if (!/^\d+$/.test(v)) return STRATEGY_DAILY_LIMIT_DEFAULT;
  const n = Number.parseInt(v, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : STRATEGY_DAILY_LIMIT_DEFAULT;
}

/** Janela nula ou iniciada há mais de 1 dia = vencida (recomeça a contagem). */
export function isGenWindowExpired(windowStart: Date | null, now: Date): boolean {
  if (!windowStart) return true;
  return windowStart.getTime() < now.getTime() - STRATEGY_GEN_WINDOW_MS;
}

export type GenState = { genCount: number; genWindowStart: Date | null };

export type GenReservation =
  | { allowed: true; genCount: number; genWindowStart: Date }
  | { allowed: false };

/** Espelho puro do UPDATE de reserva: decide e devolve o novo estado. */
export function nextGenState(state: GenState, now: Date, limit: number): GenReservation {
  if (isGenWindowExpired(state.genWindowStart, now)) {
    return { allowed: true, genCount: 1, genWindowStart: now };
  }
  if (state.genCount < limit) {
    return { allowed: true, genCount: state.genCount + 1, genWindowStart: state.genWindowStart! };
  }
  return { allowed: false };
}
