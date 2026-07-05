/**
 * threads-insights — M-110 #threads-metrics — Coleta de métricas de posts do
 * THREADS (antes só o Instagram alimentava o loop de aprendizado, mesmo o
 * Threads sendo a rede MAIS usada da conta).
 *
 * A API do Threads (host graph.threads.net) espelha o padrão da Graph API:
 *   1) GET /{media_id}?fields=permalink        → link público do post
 *   2) GET /{media_id}/insights?metric=views,likes,replies,reposts,quotes
 *      → métricas de engajamento (formato { data: [{ name, values:[{value}] }] };
 *        algumas contas devolvem `total_value` em vez de `values` — toleramos
 *        ambos).
 *
 * Mapeamento pras colunas EXISTENTES de `publications` (reuso, sem coluna nova):
 *   views            → reach   (métrica de alcance/visualização do Threads)
 *   likes            → likes
 *   replies          → comments
 *   reposts + quotes → shares  (ambos são "recompartilhar"; somamos na coluna
 *                               shares, a mais próxima que já existe — honesto,
 *                               documentado; o Threads não tem "saves").
 *
 * As funções de parse são PURAS e testáveis; a chamada de rede
 * (`fetchThreadsMetrics`) é isolada e TOLERANTE A FALHA (uma métrica ausente
 * numa conta/versão não pode derrubar a coleta). O accessToken NUNCA é logado.
 */

import type { PostMetrics } from "./post-insights.js";

const THREADS_API_BASE = "https://graph.threads.net/v1.0";

/** Métricas pedidas a /insights do Threads (nomes oficiais da API). */
const THREADS_INSIGHT_METRICS = [
  "views",
  "likes",
  "replies",
  "reposts",
  "quotes",
];

/**
 * Erro de permissão do Threads (falta o escopo threads_manage_insights): a API
 * nega o /insights. Sinalizado ao chamador (collect-insights) pra logar de forma
 * ACIONÁVEL ("reconecte o Threads") em vez de virar uma falha genérica muda.
 */
export class ThreadsInsightsScopeError extends Error {}

interface ThreadsInsightsResponse {
  data?: Array<{
    name: string;
    // Threads varia entre `values:[{value}]` e `total_value:{value}` conforme a
    // métrica/versão — lemos os dois.
    values?: Array<{ value?: number }>;
    total_value?: { value?: number };
  }>;
  error?: { code?: number; message?: string; type?: string };
}

/** Lê o valor de uma métrica nomeada, tolerando `values` OU `total_value`. */
function readThreadsMetric(
  raw: ThreadsInsightsResponse,
  name: string
): number | null {
  const metric = raw.data?.find((m) => m.name === name);
  if (!metric) return null;
  const fromValues = metric.values?.[0]?.value;
  if (typeof fromValues === "number") return fromValues;
  const fromTotal = metric.total_value?.value;
  if (typeof fromTotal === "number") return fromTotal;
  return null;
}

/**
 * Parse PURO da resposta de /insights do Threads → métricas normalizadas
 * (mapeadas pras colunas existentes). PURA e testável.
 *   views → reach | likes → likes | replies → comments
 *   reposts+quotes → shares (soma; ambos são recompartilhar)
 * `impressions` e `saves` ficam null (o Threads não expõe equivalentes).
 */
export function parseThreadsInsights(
  raw: ThreadsInsightsResponse
): Pick<PostMetrics, "reach" | "likes" | "comments" | "shares"> {
  const reposts = readThreadsMetric(raw, "reposts");
  const quotes = readThreadsMetric(raw, "quotes");
  // shares = reposts + quotes, mas só é conhecido se ao menos um dos dois veio.
  const shares =
    reposts == null && quotes == null ? null : (reposts ?? 0) + (quotes ?? 0);
  return {
    reach: readThreadsMetric(raw, "views"),
    likes: readThreadsMetric(raw, "likes"),
    comments: readThreadsMetric(raw, "replies"),
    shares,
  };
}

interface ThreadsMediaFieldsResponse {
  permalink?: string;
  error?: { code?: number; message?: string };
}

/** Parse PURO dos campos da mídia do Threads → permalink. */
export function parseThreadsMediaFields(raw: ThreadsMediaFieldsResponse): {
  permalink: string | null;
} {
  return {
    permalink:
      typeof raw.permalink === "string" && raw.permalink.length > 0
        ? raw.permalink
        : null,
  };
}

/**
 * Códigos/tipos de erro da Meta que indicam FALTA DE PERMISSÃO (escopo
 * threads_manage_insights ausente): 10 (permission denied), 200 (permissions
 * error) e o type OAuthException com essa família. Distinguem o caso ACIONÁVEL
 * (reconectar) de uma falha transitória qualquer.
 */
function isScopeDeniedError(err: { code?: number; type?: string }): boolean {
  if (err.code === 10 || err.code === 200) return true;
  return false;
}

/**
 * Busca e normaliza métricas + permalink de um post do Threads.
 * Faz DUAS chamadas tolerantes a falha (campos + insights) e mescla, no mesmo
 * espírito do post-insights do IG. Lança `ThreadsInsightsScopeError` quando a
 * API nega /insights por permissão (o chamador loga "reconecte o Threads").
 * Se AMBAS falharem por outro motivo, lança Error genérico (o item cai como
 * "falha" no lote, sem derrubar os demais). O accessToken NUNCA é logado.
 */
export async function fetchThreadsMetrics(
  mediaId: string,
  accessToken: string
): Promise<PostMetrics> {
  const metrics: PostMetrics = {
    reach: null,
    impressions: null,
    likes: null,
    comments: null,
    saves: null,
    shares: null,
    permalink: null,
  };

  let fieldsOk = false;
  let insightsOk = false;
  let scopeDenied = false;

  // 1) Campos da mídia (permalink) — barato, quase sempre disponível.
  try {
    const fieldsUrl =
      `${THREADS_API_BASE}/${mediaId}` +
      `?fields=permalink&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(fieldsUrl, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) {
      const data = (await res.json()) as ThreadsMediaFieldsResponse;
      const parsed = parseThreadsMediaFields(data);
      metrics.permalink = parsed.permalink;
      fieldsOk = true;
    }
  } catch {
    // ignora — tenta insights mesmo assim
  }

  // 2) /insights (views, likes, replies, reposts, quotes).
  try {
    const insightsUrl =
      `${THREADS_API_BASE}/${mediaId}/insights` +
      `?metric=${THREADS_INSIGHT_METRICS.join(",")}` +
      `&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(insightsUrl, {
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as ThreadsInsightsResponse;
    if (res.ok && !data.error) {
      const parsed = parseThreadsInsights(data);
      metrics.reach = parsed.reach;
      metrics.likes = parsed.likes;
      metrics.comments = parsed.comments;
      metrics.shares = parsed.shares;
      insightsOk = true;
    } else if (data.error && isScopeDeniedError(data.error)) {
      // Escopo threads_manage_insights ausente: caso ACIONÁVEL (reconectar).
      scopeDenied = true;
    }
  } catch {
    // ignora — mescla o que tiver
  }

  if (scopeDenied) {
    throw new ThreadsInsightsScopeError(
      "Threads negou /insights por permissão (falta threads_manage_insights)"
    );
  }
  if (!fieldsOk && !insightsOk) {
    throw new Error(
      `threads-insights: falha ao buscar métricas da mídia ${mediaId}`
    );
  }

  return metrics;
}
