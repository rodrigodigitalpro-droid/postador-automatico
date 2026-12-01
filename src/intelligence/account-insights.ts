// src/intelligence/account-insights.ts
//
// M-244 — CRESCIMENTO DIA A DIA: insights da CONTA do Instagram por dia BRT.
//
// Mandato do fundador (25/11/2026): "monitorar os resultados (...) fazendo com
// que o número de seguidores, espectadores e engajadores aumentem dia após dia".
// Seguidores por dia já existem (follower_snapshots, desde 23/07). Espectadores
// e engajadores vêm daqui: GET /{ig-user-id}/insights com metric_type=total_value
// e period=day (doc oficial lida em 25/11/2026):
//   • reach, views, accounts_engaged, total_interactions, likes, comments,
//     shares, saves — disponíveis com menos de 100 seguidores (a conta tem 99);
//   • follows_and_unfollows e follower_count — NÃO (exigem 100+), por isso
//     ficam de fora;
//   • o número vem em data[i].total_value.value (não em values[0].value);
//   • a Meta atrasa até 48 h: o mesmo dia é recoletado por 3 dias.
// Uma métrica não suportada derruba a chamada combinada inteira; nesse caso
// refazemos UMA A UMA para não perder as outras. O token NUNCA é logado.
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

export const ACCOUNT_DAILY_METRICS = [
  "reach",
  "views",
  "accounts_engaged",
  "total_interactions",
  "likes",
  "comments",
  "shares",
  "saves",
] as const;
export type AccountDailyMetric = (typeof ACCOUNT_DAILY_METRICS)[number];
export type AccountDailyValues = Record<AccountDailyMetric, number | null>;

/** Quantos dias completos para trás recoletar (a Meta consolida em até 48 h). */
export const DIAS_RECOLETA = 3;

const BRT_OFFSET_H = 3;

/** PURA — janela de um dia BRT ('YYYY-MM-DD') em segundos Unix (since/until). */
export function janelaDiaBrt(dia: string): { since: number; until: number } {
  const [y, m, d] = dia.split("-").map(Number);
  const since = Date.UTC(y, m - 1, d, BRT_OFFSET_H, 0, 0) / 1000;
  return { since, until: since + 86_400 };
}

/** PURA — os `n` últimos dias BRT COMPLETOS (ontem primeiro), 'YYYY-MM-DD'. */
export function diasParaColetar(agora: Date, n: number = DIAS_RECOLETA): string[] {
  const brt = new Date(agora.getTime() - BRT_OFFSET_H * 3_600_000);
  const out: string[] = [];
  for (let k = 1; k <= n; k++) {
    const d = new Date(Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate() - k));
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

interface InsightsResponse {
  data?: Array<{
    name?: string;
    total_value?: { value?: number };
    values?: Array<{ value?: number }>;
  }>;
  error?: { message?: string; code?: number };
}

/**
 * PURA — lê a resposta de /insights. total_value.value (formato documentado
 * para metric_type=total_value); values[0].value como reserva. Métrica ausente
 * na resposta → null (a Meta devolve conjunto vazio quando não há dado).
 */
export function parseAccountInsights(raw: unknown): Partial<AccountDailyValues> {
  const out: Partial<AccountDailyValues> = {};
  const data = (raw as InsightsResponse)?.data;
  if (!Array.isArray(data)) return out;
  for (const item of data) {
    const nome = item?.name as AccountDailyMetric | undefined;
    if (!nome || !(ACCOUNT_DAILY_METRICS as readonly string[]).includes(nome)) continue;
    const v = item.total_value?.value ?? item.values?.[0]?.value;
    out[nome] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return out;
}

function url(igUserId: string, metrics: readonly string[], dia: string, token: string): string {
  const { since, until } = janelaDiaBrt(dia);
  const q = new URLSearchParams({
    metric: metrics.join(","),
    period: "day",
    metric_type: "total_value",
    since: String(since),
    until: String(until),
    access_token: token,
  });
  return `${META_GRAPH_BASE}/${igUserId}/insights?${q.toString()}`;
}

async function chamar(
  fetchFn: typeof fetch,
  endereco: string
): Promise<Partial<AccountDailyValues> | null> {
  try {
    const res = await fetchFn(endereco, { signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => ({}))) as InsightsResponse;
    if (!res.ok || body.error) return null;
    return parseAccountInsights(body);
  } catch {
    return null;
  }
}

/**
 * Métricas de UM dia BRT da conta. Combinada primeiro; se falhar, uma a uma.
 * null = nenhuma métrica veio (não grava nada). Nunca lança; nunca loga token.
 */
export async function fetchAccountDailyMetrics(
  igUserId: string,
  accessToken: string,
  dia: string,
  fetchFn: typeof fetch = fetch
): Promise<AccountDailyValues | null> {
  const vazio = Object.fromEntries(ACCOUNT_DAILY_METRICS.map((m) => [m, null])) as AccountDailyValues;
  const combinada = await chamar(fetchFn, url(igUserId, ACCOUNT_DAILY_METRICS, dia, accessToken));
  if (combinada) return { ...vazio, ...combinada };
  let algum = false;
  const r = { ...vazio };
  for (const m of ACCOUNT_DAILY_METRICS) {
    const uma = await chamar(fetchFn, url(igUserId, [m], dia, accessToken));
    if (uma && uma[m] !== undefined) {
      r[m] = uma[m] ?? null;
      algum = true;
    }
  }
  return algum ? r : null;
}
