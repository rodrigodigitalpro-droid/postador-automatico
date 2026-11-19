// src/engagement/comment-cycle.ts
//
// M-224 — CICLO DE COMENTÁRIOS MAIS BARATO (comment-dm + reply-comments).
//
// 1. PRÉ-FILTRO por comments_count: UMA chamada /{ig-user-id}/media por conta
//    devolve a contagem de comentários das 25 mídias mais recentes. Post sem
//    comentário não precisa de GET /comments — no ciclo de 15min do comment-dm
//    (até 30 posts por conta no ciclo frio) isso corta a maior parte das
//    chamadas à Graph. Falha da chamada → null → comportamento antigo (busca
//    tudo). Mídia fora das 25 recentes → busca (conservador).
// 2. CADÊNCIA do reply-comments: deixou de ser schedules.task (plano free com
//    10/10 schedules) e roda no fim do ciclo do comment-dm. Sem a flag
//    REPLY_COMMENTS_FAST, mantém a cadência antiga de 2h, derivada da hora do
//    próprio cron (hora UTC par + ciclo :00) — sem estado persistido.
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

/** Mídias recentes consultadas no pré-filtro (espelha a spec do M-224). */
export const PREFILTER_MEDIA_LIMIT = 25;

/**
 * Contagem de comentários das mídias recentes da conta (mediaId → count).
 * NUNCA lança: qualquer falha devolve null (o chamador busca tudo, como antes).
 * O accessToken nunca é logado.
 */
export async function fetchMediaCommentCounts(
  igUserId: string,
  accessToken: string
): Promise<Map<string, number> | null> {
  try {
    const url =
      `${META_GRAPH_BASE}/${igUserId}/media` +
      `?fields=id,comments_count&limit=${PREFILTER_MEDIA_LIMIT}` +
      `&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const data = (await res.json()) as {
      data?: Array<{ id?: string; comments_count?: number }>;
      error?: unknown;
    };
    if (!res.ok || data.error || !Array.isArray(data.data)) return null;
    const counts = new Map<string, number>();
    for (const m of data.data) {
      if (m.id && typeof m.comments_count === "number") {
        counts.set(m.id, m.comments_count);
      }
    }
    return counts;
  } catch {
    return null;
  }
}

/**
 * Vale buscar os comentários desta mídia? PURA.
 * Sem contagem (pré-filtro falhou) ou mídia fora da janela → true (conservador).
 * Só pula quando a Graph DISSE que a mídia tem 0 comentários.
 */
export function precisaBuscarComentarios(
  counts: Map<string, number> | null,
  mediaId: string
): boolean {
  if (!counts) return true;
  const c = counts.get(mediaId);
  if (c === undefined) return true;
  return c > 0;
}

/**
 * O reply-comments roda neste ciclo do comment-dm? PURA.
 * fast=true (REPLY_COMMENTS_FAST) → todo ciclo. Senão, só no ciclo :00 das
 * horas UTC pares — exatamente o antigo cron "0 *\/2 * * *".
 */
export function deveResponderComentariosNoCiclo(
  timestamp: Date,
  fast: boolean
): boolean {
  if (fast) return true;
  return timestamp.getUTCHours() % 2 === 0 && timestamp.getUTCMinutes() < 15;
}
