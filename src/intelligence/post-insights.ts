/**
 * post-insights — Coleta de métricas por publicação no Instagram (Fase 3).
 *
 * Busca métricas de uma mídia publicada (platformMediaId) via Graph API e as
 * normaliza num `PostMetrics`. As funções de parse são PURAS e testáveis; a
 * chamada de rede (`fetchMediaInsights`) é isolada.
 *
 * Robustez: a disponibilidade de métricas varia por tipo de mídia e versão da
 * API (uma métrica inválida derruba a chamada de /insights). Por isso fazemos
 * DUAS chamadas independentes — campos da mídia (like_count/comments_count,
 * sempre disponíveis) e /insights (reach/saved/shares/...) — e mesclamos o que
 * vier, tolerando falha de qualquer uma delas.
 *
 * O accessToken NUNCA é logado.
 */

import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

const META_API_BASE = META_GRAPH_BASE;

/**
 * v4.5 (M-40) — total de seguidores da conta. null em qualquer falha
 * (graceful: o snapshot do dia simplesmente não é gravado).
 * O accessToken NUNCA é logado.
 */
export async function fetchFollowersCount(
  igUserId: string,
  accessToken: string
): Promise<number | null> {
  try {
    const res = await fetch(
      `${META_API_BASE}/${igUserId}?fields=followers_count&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(15_000) }
    );
    const data = (await res.json()) as {
      followers_count?: number;
      error?: { message?: string };
    };
    if (!res.ok || data.error || typeof data.followers_count !== "number") {
      return null;
    }
    return data.followers_count;
  } catch {
    return null;
  }
}

/** Métricas normalizadas de uma publicação. `null` = indisponível. */
export interface PostMetrics {
  reach: number | null;
  impressions: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  // M-110 #permalink — link REAL do post na rede de origem. Vem de graça no
  // MESMO GET de campos da mídia (?fields=...,permalink), sem chamada extra. O
  // histórico usa este link em vez de MONTAR a URL a partir do platformMediaId
  // (id numérico ≠ shortcode do IG → 404). null quando a rede não devolveu.
  permalink: string | null;
}

/** Métricas pedidas a /insights (as sempre-disponíveis vêm dos campos da mídia). */
const INSIGHT_METRICS = ["reach", "saved", "shares", "total_interactions"];

interface MetaInsightsResponse {
  data?: Array<{ name: string; values?: Array<{ value: number }> }>;
}

interface MetaMediaFieldsResponse {
  like_count?: number;
  comments_count?: number;
  // M-110 #permalink — URL pública do post no IG (vem no mesmo GET de campos).
  permalink?: string;
}

/** Lê o primeiro valor de uma métrica nomeada da resposta de /insights. */
function readMetric(
  raw: MetaInsightsResponse,
  name: string
): number | null {
  const metric = raw.data?.find((m) => m.name === name);
  const value = metric?.values?.[0]?.value;
  return typeof value === "number" ? value : null;
}

/** Parse PURO da resposta de /insights → métricas parciais. */
export function parseInsightsResponse(
  raw: MetaInsightsResponse
): Pick<PostMetrics, "reach" | "saves" | "shares"> {
  return {
    reach: readMetric(raw, "reach"),
    saves: readMetric(raw, "saved"),
    shares: readMetric(raw, "shares"),
  };
}

/** Parse PURO dos campos da mídia → likes/comments/permalink. */
export function parseMediaFields(raw: MetaMediaFieldsResponse): {
  likes: number | null;
  comments: number | null;
  permalink: string | null;
} {
  return {
    likes: typeof raw.like_count === "number" ? raw.like_count : null,
    comments: typeof raw.comments_count === "number" ? raw.comments_count : null,
    // M-110 #permalink — só grava se vier string não-vazia (defensivo).
    permalink:
      typeof raw.permalink === "string" && raw.permalink.length > 0
        ? raw.permalink
        : null,
  };
}

/**
 * Taxa de engajamento = (likes + comments + saves + shares) / max(reach, 1).
 * PURA. Retorna null se não houver nenhuma interação nem reach conhecidos.
 */
export function computeEngagementRate(m: PostMetrics): number | null {
  const interactions =
    (m.likes ?? 0) + (m.comments ?? 0) + (m.saves ?? 0) + (m.shares ?? 0);
  const allUnknown =
    m.likes == null &&
    m.comments == null &&
    m.saves == null &&
    m.shares == null &&
    m.reach == null;
  if (allUnknown) return null;
  const denom = m.reach && m.reach > 0 ? m.reach : Math.max(interactions, 1);
  return interactions / denom;
}

/**
 * Busca e normaliza as métricas de uma mídia publicada.
 * Faz duas chamadas tolerantes a falha (campos + insights) e mescla.
 * Lança apenas se AMBAS falharem (sinal de token/permissão inválidos).
 */
export async function fetchMediaInsights(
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

  // 1) Campos da mídia (like_count, comments_count, permalink) — quase sempre
  // disponíveis. M-110 #permalink: adicionamos `permalink` ao MESMO GET (sem
  // chamada extra) pra o histórico linkar o post real em vez de montar a URL
  // do platformMediaId (id numérico ≠ shortcode → 404).
  try {
    const fieldsUrl =
      `${META_API_BASE}/${mediaId}` +
      `?fields=like_count,comments_count,permalink&access_token=${accessToken}`;
    // M-65 #7: timeout client-side — sem ele uma conexão pendurada à Graph API
    // consome o run de collect-insights e pode cortar o lote no meio.
    const res = await fetch(fieldsUrl, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) {
      const data = (await res.json()) as MetaMediaFieldsResponse;
      const parsed = parseMediaFields(data);
      metrics.likes = parsed.likes;
      metrics.comments = parsed.comments;
      metrics.permalink = parsed.permalink;
      fieldsOk = true;
    }
  } catch {
    // ignora — tenta insights mesmo assim
  }

  // 2) /insights (reach, saved, shares).
  try {
    const insightsUrl =
      `${META_API_BASE}/${mediaId}/insights` +
      `?metric=${INSIGHT_METRICS.join(",")}&access_token=${accessToken}`;
    // M-65 #7: timeout client-side (idem ao bloco de campos acima).
    const res = await fetch(insightsUrl, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) {
      const data = (await res.json()) as MetaInsightsResponse;
      const parsed = parseInsightsResponse(data);
      metrics.reach = parsed.reach;
      metrics.saves = parsed.saves;
      metrics.shares = parsed.shares;
      insightsOk = true;
    }
  } catch {
    // ignora
  }

  if (!fieldsOk && !insightsOk) {
    throw new Error(`post-insights: falha ao buscar métricas da mídia ${mediaId}`);
  }

  return metrics;
}
