// ============================================================
// W-60 — política do AutoRefresh adaptativo (módulo puro, testável).
//
// Antes o <AutoRefresh /> chamava router.refresh() a cada 20 s fixos em
// dashboard, engajar, radar e roteiros (~1.440 renders/dia por aba aberta —
// cada um re-roda as queries da página no Postgres). Agora o intervalo segue
// o que a página realmente espera:
//   - item em trânsito (publicando, regenerando, frase da IA a caminho,
//     geração disparada) → 15 s, pra resposta chegar rápido;
//   - nada em trânsito → 120 s (o motor gera em horários, não a cada segundo);
//   - aba oculta OU 10 min sem interação do usuário → pausa (null). Volta ao
//     interagir/voltar pra aba (o componente re-busca na hora).
// ============================================================

export const IN_FLIGHT_INTERVAL_MS = 15_000;
export const IDLE_INTERVAL_MS = 120_000;
export const IDLE_PAUSE_AFTER_MS = 10 * 60_000;

/** Janela em que uma ação disparada pelo usuário (gerar roteiro, vasculhar o
 *  radar) conta como "em trânsito" sem marcador no banco. */
export const CLIENT_IN_FLIGHT_WINDOW_MS = 5 * 60_000;

export type AutoRefreshState = {
  /** Há item em trânsito que deve aparecer em breve. */
  inFlight: boolean;
  /** Tempo desde a última interação do usuário com a página. */
  idleMs: number;
  /** Aba oculta (document.hidden). */
  hidden?: boolean;
};

/** Próximo intervalo do polling em ms, ou null quando deve pausar. */
export function nextIntervalMs({ inFlight, idleMs, hidden = false }: AutoRefreshState): number | null {
  if (hidden) return null;
  if (idleMs >= IDLE_PAUSE_AFTER_MS) return null;
  return inFlight ? IN_FLIGHT_INTERVAL_MS : IDLE_INTERVAL_MS;
}

/** Dashboard: publicação em trânsito (o motor está regenerando/publicando). */
export function hasInFlightPublication(rows: ReadonlyArray<{ status: string | null }>): boolean {
  return rows.some((r) => r.status === 'regenerating' || r.status === 'publishing');
}

/** Janela do enrich (frase da IA) — a mesma do card (M-162, ENRICH_WINDOW_MS). */
export const RADAR_ENRICH_WINDOW_MS = 3 * 60_000;

/** Radar: candidato 'new' recente ainda sem suggestedPhrase (enrich a caminho). */
export function hasRadarCandidateInFlight(
  rows: ReadonlyArray<{
    status: string | null;
    suggestedPhrase: string | null;
    discoveredAt: Date | string | null;
  }>,
  now: number = Date.now(),
): boolean {
  return rows.some((r) => {
    if (r.status !== 'new') return false;
    if ((r.suggestedPhrase ?? '').trim()) return false;
    if (!r.discoveredAt) return false;
    const age = now - new Date(r.discoveredAt).getTime();
    return age >= 0 && age < RADAR_ENRICH_WINDOW_MS;
  });
}
