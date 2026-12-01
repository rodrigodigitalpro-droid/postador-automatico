// src/intelligence/external-candidates.ts
//
// M-238 — PONTE AGENT-REACH → RADAR: candidatos achados FORA do motor.
//
// CONTEXTO: a fonte X do radar (x-watchlist.ts, M-168) só lê uma lista FIXA
// de 14 perfis — o X não tem busca gratuita na API e o fxtwitter só resolve
// por handle/status. O dono instalou localmente o Agent-Reach (CLI de leitura
// de redes) com uma conta SECUNDÁRIA logada no X, que faz busca no X inteiro.
// O script local scripts/agent-reach-bridge.mjs roda essa busca no PC do dono
// e entrega só as URLs de status à task ingest-external-candidates — o PC
// nunca toca o banco.
//
// O QUE ESTE MÓDULO FAZ (puro + um fetch isolado): valida o payload (zod),
// extrai o id do status de cada URL e RE-RESOLVE cada post pelo fxtwitter,
// reaproveitando o mapFxTimeline da watchlist — mesmo shape de candidato,
// mesma régua de viralização (desde a Fase 14, a do post COM vídeo:
// VIRAL_X_VIDEO_*, com o descarte de GIF, vídeo curto e post sensível e a
// variante de até 1080p), mesma janela de frescor, mesma allowlist de CDN e
// mesmo teto de duração. O que a busca diz sobre o post (texto, autor) NÃO é
// confiado: vale o que o fxtwitter devolve. Post sem vídeo é DESCARTADO (a
// ponte existe para alimentar o tweet-reel).
import { z } from "zod";
import type { RadarCandidate } from "./viral-radar.js";
import { mapFxTimeline, X_WATCHLIST_WINDOW_HOURS } from "./x-watchlist.js";
import { envInt } from "../config/env.js";

/** Teto de itens por disparo (a ponte manda no máximo ~6 queries × poucos). */
export const MAX_EXTERNAL_ITEMS = 50;

/** Fontes externas aceitas (valor registrado em radar_runs.trigger). */
export const EXTERNAL_SOURCES = ["agent-reach-x", "agent-reach-reddit"] as const;
export type ExternalSource = (typeof EXTERNAL_SOURCES)[number];

/** M-238 — contrato do payload da task ingest-external-candidates. */
export const ExternalCandidatesPayloadSchema = z.object({
  source: z.enum(EXTERNAL_SOURCES),
  userId: z.string().trim().min(1).optional(),
  items: z
    .array(
      z.object({
        url: z.string().trim().min(1).max(2000),
        author: z.string().max(200).optional(),
        text: z.string().max(5000).optional(),
        publishedAt: z.string().max(100).optional(),
      })
    )
    .min(1)
    .max(MAX_EXTERNAL_ITEMS),
});
export type ExternalCandidatesPayload = z.infer<
  typeof ExternalCandidatesPayloadSchema
>;

const X_HOST_RE = /^(?:www\.|mobile\.)?(?:x\.com|twitter\.com)$/i;
const STATUS_PATH_RE = /^\/(?:[A-Za-z0-9_]{1,20}|i(?:\/web)?)\/status(?:es)?\/(\d{6,25})(?:\/|$)/;
/** Link de status do X dentro de texto livre (post do Reddit citando tweet). */
const STATUS_IN_TEXT_RE =
  /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_/]{1,30}\/status(?:es)?\/\d{6,25}/gi;

/** PURA — id numérico do status de uma URL do X/Twitter; null se não for. */
export function xStatusIdFromUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!X_HOST_RE.test(u.hostname)) return null;
  return STATUS_PATH_RE.exec(u.pathname)?.[1] ?? null;
}

/**
 * PURA — ids de status distintos de um lote, na ordem de chegada. A URL do
 * item vale primeiro; sem ela (caso do Reddit: o permalink é do Reddit), o
 * texto é varrido atrás de um link de tweet citado.
 */
export function collectStatusIds(
  items: ReadonlyArray<{ url: string; text?: string }>
): { ids: string[]; semStatus: number } {
  const ids: string[] = [];
  const seen = new Set<string>();
  let semStatus = 0;
  for (const it of items) {
    const found: string[] = [];
    const direct = xStatusIdFromUrl(it.url);
    if (direct) {
      found.push(direct);
    } else {
      for (const m of (it.text ?? "").matchAll(STATUS_IN_TEXT_RE)) {
        const id = xStatusIdFromUrl(m[0]);
        if (id) found.push(id);
      }
    }
    if (found.length === 0) {
      semStatus++;
      continue;
    }
    for (const id of found) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return { ids, semStatus };
}

/** Opções do mapeamento do status (nowMs por parâmetro → PURA). */
export interface MapFxStatusOptions {
  nowMs: number;
  windowHours?: number;
  minViews?: number;
  minLikes?: number;
}

/**
 * PURA — resposta do fxtwitter `/status/<id>` → candidato 'x' (com vídeo) ou
 * null. Reaproveita o mapFxTimeline da watchlist (M-168) embrulhando o tweet
 * numa "timeline" de um item: filtros e convenções idênticos. Um 'x-text'
 * (post sem vídeo) é descartado — a ponte só alimenta o tweet-reel.
 *
 * Fase 14 (1c) — o candidato sai SEM `contaLida`: aqui o post é relido por id,
 * ninguém leu a página de uma conta. O "handle" passado ao mapFxTimeline é só
 * o autor do post (ou "i"); deixá-lo no candidato gravaria o próprio autor
 * como a conta em que o post foi achado.
 */
export function mapFxStatusToCandidate(
  json: unknown,
  statusId: string,
  opts: MapFxStatusOptions
): RadarCandidate | null {
  const tweet = (json as { tweet?: { author?: { screen_name?: string } } })
    ?.tweet;
  if (!tweet || typeof tweet !== "object") return null;
  const handle = tweet.author?.screen_name ?? "i";
  const [c] = mapFxTimeline({ results: [{ id: statusId, ...tweet }] }, handle, {
    nowMs: opts.nowMs,
    windowHours:
      opts.windowHours ??
      envInt("AGENT_REACH_WINDOW_HOURS", X_WATCHLIST_WINDOW_HOURS, { min: 1 }),
    minViews: opts.minViews,
    minLikes: opts.minLikes,
  });
  return c && c.sourcePlatform === "x" ? { ...c, contaLida: undefined } : null;
}

/** Contagem do que caiu em cada etapa (vai pro log da task). */
export interface ResolveExternalStats {
  recebidos: number;
  semStatus: number;
  statusDistintos: number;
  falhasFx: number;
  semVideoOuForaDoPiso: number;
  candidatos: number;
}

/**
 * Re-resolve cada status pelo fxtwitter (mesma infra da watchlist). Falha
 * POR ITEM é isolada (conta e segue). Nunca lança.
 */
export async function resolveExternalXCandidates(
  items: ReadonlyArray<{ url: string; text?: string }>,
  opts: {
    nowMs?: number;
    fetchImpl?: typeof fetch;
    minViews?: number;
    minLikes?: number;
    windowHours?: number;
  } = {}
): Promise<{ candidates: RadarCandidate[]; stats: ResolveExternalStats }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowMs = opts.nowMs ?? Date.now();
  const { ids, semStatus } = collectStatusIds(items);
  const candidates: RadarCandidate[] = [];
  let falhasFx = 0;
  let descartados = 0;
  for (const id of ids) {
    try {
      const res = await fetchImpl(`https://api.fxtwitter.com/status/${id}`, {
        headers: { "User-Agent": "PostadorAutomatico/1.0 (radar de virais)" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        falhasFx++;
        continue;
      }
      const c = mapFxStatusToCandidate(await res.json(), id, {
        nowMs,
        minViews: opts.minViews,
        minLikes: opts.minLikes,
        windowHours: opts.windowHours,
      });
      if (c) candidates.push(c);
      else descartados++;
    } catch {
      falhasFx++;
    }
  }
  return {
    candidates,
    stats: {
      recebidos: items.length,
      semStatus,
      statusDistintos: ids.length,
      falhasFx,
      semVideoOuForaDoPiso: descartados,
      candidatos: candidates.length,
    },
  };
}
