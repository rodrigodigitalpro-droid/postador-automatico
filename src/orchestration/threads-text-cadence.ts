// src/orchestration/threads-text-cadence.ts
// M-60 — resolução da cadência do texto puro do Threads (módulo puro, testável).
// Mantido fora do `trigger/enqueue-threads-text.ts` porque aquele arquivo importa
// o client do banco (que lança sem DATABASE_URL) — aqui é lógica pura, sem efeitos.

/**
 * Intervalo EFETIVO (horas) do texto puro do Threads pra uma conta:
 * a coluna do painel (`threadsTextIntervalHours`) MANDA quando > 0; caso
 * contrário cai pro fallback global do env. <=0 / inválido nos dois = 0 (desligado).
 *
 * @param accountHours valor da coluna `social_accounts.threads_text_interval_hours`
 * @param envHours     fallback global (env `THREADS_TEXT_INTERVAL_HOURS`)
 */
export function resolveThreadsTextIntervalHours(
  accountHours: number | null | undefined,
  envHours: number | null | undefined
): number {
  const acc = Number(accountHours ?? 0);
  if (Number.isFinite(acc) && acc > 0) return acc;
  const env = Number(envHours ?? 0);
  return Number.isFinite(env) && env > 0 ? env : 0;
}
