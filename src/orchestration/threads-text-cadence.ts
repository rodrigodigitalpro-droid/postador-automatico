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
/**
 * review M-141 — FOLGA DE CRON: o cron roda de hora em hora, então um post
 * publicado 9h10 com intervalo de 24h nunca estaria "due" às 9h do dia
 * seguinte (faltam 10min) → só às 10h → +1h de drift POR DIA e, com a janela
 * da manhã (6h-15h), um dia inteiro SEM post a cada ~10 dias. A folga de
 * 55min faz "quase na hora" contar como na hora; o disparo duplo é impossível
 * (o guard de createdAt do M-135 cobre o ciclo seguinte).
 */
export const THREADS_DUE_SLACK_MS = 55 * 60 * 1000;

export function isThreadsTextDue(
  lastPublishedAt: Date | null | undefined,
  intervalHours: number,
  now: Date,
  slackMs = 0
): boolean {
  if (!lastPublishedAt) return true;
  const intervalMs = intervalHours * 3_600_000;
  return now.getTime() - lastPublishedAt.getTime() >= intervalMs - slackMs;
}

// ── M-141 (CÉREBRO VIRAL) — janela de MANHÃ do Threads ─────────────────────
// Medido (Buffer 2,5M posts do Threads): manhã de dia útil 6-11h vence, com
// picos qui 9h / qua 9h / qua 12h; noite (18-23h) UNDERPERFORMA todos os dias
// — o INVERSO do Instagram. E a recência é super-indexada: post >24h some do
// For You. O texto do Threads, portanto, só sai dentro da janela da manhã
// (default 6h-15h BRT); fora dela o cron pula e o post sai na manhã seguinte.

const BRT_OFFSET_HOURS = -3;
const DEFAULT_THREADS_WINDOW: readonly [number, number] = [6, 15];

/** Parse de "H-H" (ex.: "6-15", horas BRT). Inválido → janela default. PURA. */
export function parseThreadsWindow(
  raw: string | null | undefined
): readonly [number, number] {
  if (!raw) return DEFAULT_THREADS_WINDOW;
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(raw.trim());
  if (!m) return DEFAULT_THREADS_WINDOW;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (start >= 0 && start < 24 && end > start && end <= 24) {
    return [start, end];
  }
  return DEFAULT_THREADS_WINDOW;
}

/**
 * PURA — `now` está dentro da janela de publicação do texto do Threads
 * (horas BRT, [início, fim))? Janela "0-24" = sempre (desliga o gate).
 */
export function isWithinThreadsWindow(
  now: Date,
  window: readonly [number, number] = DEFAULT_THREADS_WINDOW
): boolean {
  const brtHour =
    (((now.getUTCHours() + BRT_OFFSET_HOURS) % 24) + 24) % 24;
  return brtHour >= window[0] && brtHour < window[1];
}
