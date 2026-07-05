// src/orchestration/threads-text-cadence.ts
// M-60 — resolução da cadência do texto puro do Threads (módulo puro, testável).
// Mantido fora do `trigger/enqueue-threads-text.ts` porque aquele arquivo importa
// o client do banco (que lança sem DATABASE_URL) — aqui é lógica pura, sem efeitos.

/**
 * Intervalo EFETIVO (horas) do texto puro do Threads pra uma conta.
 *
 * Semântica de sentinela (F2, M-108):
 *   acc < 0  → DESLIGADO explícito pelo usuário → retorna 0 SEM cair no env.
 *              PORQUÊ: antes '0' significava "usar fallback do env", então a
 *              opção 'Desligado' (0) não desligava nada quando o env estava
 *              setado. Agora o painel grava -1 para 'Desligado' e o env fica
 *              incapaz de "reativar" a cadência à revelia do usuário.
 *   acc > 0  → a coluna do painel MANDA (intervalo escolhido).
 *   acc == 0 → 'padrão do sistema': cai pro fallback global do env.
 *   env <= 0 / inválido → 0 (desligado).
 *
 * @param accountHours valor da coluna `social_accounts.threads_text_interval_hours`
 * @param envHours     fallback global (env `THREADS_TEXT_INTERVAL_HOURS`)
 */
export function resolveThreadsTextIntervalHours(
  accountHours: number | null | undefined,
  envHours: number | null | undefined
): number {
  const acc = Number(accountHours ?? 0);
  // F2 (M-108) — sentinela de desligamento: valor negativo desliga ANTES do env.
  if (Number.isFinite(acc) && acc < 0) return 0;
  if (Number.isFinite(acc) && acc > 0) return acc;
  const env = Number(envHours ?? 0);
  return Number.isFinite(env) && env > 0 ? env : 0;
}

/**
 * AUD-F7 — já passou tempo suficiente desde o último post de texto PUBLICADO?
 * (decisão pura, testável — a query do banco fica no trigger).
 *
 * A âncora é o `publishedAt` do último post de texto com status='published',
 * NÃO o `createdAt`. PORQUÊ: um post aprovado com ATRASO (criado 8h, publicado
 * 14h) media o intervalo a partir das 8h e deixava o próximo texto sair colado
 * no das 14h. Ancorar no momento de PUBLICAÇÃO real espaça de fato os posts.
 * Posts nunca publicados não têm publishedAt (passam como null) e NÃO contam:
 * sem publicação anterior, está sempre na hora (return true).
 *
 * @param lastPublishedAt publishedAt do último post de texto publicado (ou null/undefined)
 * @param intervalHours   intervalo efetivo em horas (>0; ver resolveThreadsTextIntervalHours)
 * @param now             instante de referência
 */
export function isThreadsTextDue(
  lastPublishedAt: Date | null | undefined,
  intervalHours: number,
  now: Date
): boolean {
  if (!lastPublishedAt) return true;
  const intervalMs = intervalHours * 3_600_000;
  return now.getTime() - lastPublishedAt.getTime() >= intervalMs;
}
