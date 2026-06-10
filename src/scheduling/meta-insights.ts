import type { DailyInsight } from "./schedule-schema.js";
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

/**
 * Busca metricas diarias de reach e total_interactions via Meta Insights API.
 * Retorna dados dos ultimos 30 dias.
 *
 * NOTA: Meta Insights API nao fornece dados por hora — apenas period=day.
 * Isso eh uma limitacao confirmada da API (3 fontes independentes).
 */
export async function fetchDailyInsights(
  pageId: string,
  accessToken: string
): Promise<DailyInsight[]> {
  const since = Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000);
  const until = Math.floor(Date.now() / 1000);

  const url =
    `${META_GRAPH_BASE}/${pageId}/insights` +
    `?metric=reach,total_interactions` +
    `&period=day` +
    `&since=${since}&until=${until}` +
    `&access_token=${accessToken}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Meta Insights API error: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as MetaInsightsResponse;
  return parseInsightsResponse(data);
}

interface MetaInsightsResponse {
  data: Array<{
    name: string;
    period: string;
    values: Array<{ value: number; end_time: string }>;
  }>;
}

function parseInsightsResponse(raw: MetaInsightsResponse): DailyInsight[] {
  const reachMetric = raw.data?.find((m) => m.name === "reach");
  const interactionsMetric = raw.data?.find((m) => m.name === "total_interactions");

  if (!reachMetric?.values?.length) return [];

  return reachMetric.values.map((rv, i) => ({
    date: rv.end_time.split("T")[0],
    reach: rv.value,
    interactions: interactionsMetric?.values?.[i]?.value ?? 0,
  }));
}
