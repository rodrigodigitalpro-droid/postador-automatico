// src/orchestration/x-trends-only.ts
//
// M-239 — CONTA DO DONO PUBLICA SÓ TWEET-REEL DO X DE TENDÊNCIA DE IA.
//
// Pedido do dono (23/11/2026): "fique as postagens somente nos vídeos retirados
// do X sobre as novas tendências virais da IA". O formato vencedor é o
// tweet-reel (vídeo do X + frase de recontextualização); todo o resto que o
// piloto automático gera para a conta do dono (reel animado do zero, carrossel,
// imagem, tweet-print, carrossel do radar, Threads texto, tweet-reel com clipe
// de YouTube/Reddit/Bluesky/Mastodon) sai do ar.
//
// ESCOPO (decisão do orquestrador, não negociável sem o dono):
//   • vale SÓ para a conta do dono do radar (env VIRAL_RADAR_USER_ID — a mesma
//     identificação que discover-viral-clips / ingest-external-candidates /
//     mount-comment-agenda já usam). Contas de clientes do SaaS não mudam;
//   • posts MANUAIS (post-custom, uploads, /radar manual, "Gerar agora") não
//     são bloqueados;
//   • nunca narração/TTS.
//
// Kill-switch: X_TRENDS_ONLY=off volta ao comportamento anterior byte a byte
// (todos os cortes perguntam xTrendsOnlyFor/ xTrendsOnlyEnabled antes de agir).
// Sem VIRAL_RADAR_USER_ID a flag não faz nada (seguro para os clientes).
//
// PURO: sem I/O. Só lê env (injetável nos testes).

import { envFlag } from "../config/env.js";
import { domainSignals } from "../intelligence/viral-radar.js";
import { DEFAULT_X_WATCHLIST } from "../intelligence/x-watchlist.js";

/** Nome da env da flag (default ON). */
export const X_TRENDS_ONLY_ENV = "X_TRENDS_ONLY";

/**
 * Nome da env com o INSTANTE (ISO 8601) em que a flag passou a valer. Usado
 * só pelo publish-approved para segurar o que JÁ estava na fila do dono antes
 * da virada (ver xTrendsHoldSince). Ausente/ inválida → nada é segurado.
 */
export const X_TRENDS_ONLY_SINCE_ENV = "X_TRENDS_ONLY_SINCE";

/** A flag global está ligada? Default ON (pedido do dono). */
export function xTrendsOnlyEnabled(): boolean {
  return envFlag(X_TRENDS_ONLY_ENV, true);
}

/** Id do dono do radar (VIRAL_RADAR_USER_ID aparado) ou null. */
export function radarOwnerId(
  env: Record<string, string | undefined> = process.env
): string | null {
  const id = env.VIRAL_RADAR_USER_ID?.trim();
  return id ? id : null;
}

/**
 * PURA — este userId é o dono do radar? Reaproveita a identificação que o
 * motor já usa (VIRAL_RADAR_USER_ID). Sem a env definida → false para todos.
 */
export function isOwnerAccount(
  userId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  const owner = radarOwnerId(env);
  return !!owner && !!userId && userId.trim() === owner;
}

/** A restrição X-only vale para esta conta? (flag ligada E é o dono). */
export function xTrendsOnlyFor(
  userId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return xTrendsOnlyEnabled() && isOwnerAccount(userId, env);
}

/** Handles da watchlist (minúsculos, sem @) — todas são contas de IA. */
const WATCHLIST_HANDLES = new Set(
  DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase())
);

/**
 * PURA — o candidato é um VÍDEO DO X sobre IA?
 *
 * FONTE ÚNICA da regra para o picker do autopilot E para a contagem de
 * suprimento (lição do M-192/M-198: duas cópias da mesma pergunta divergem).
 *   • fonte 'x' (watchlist, ponte Agent-Reach, link do X colado no painel);
 *   • com vídeo (videoUrl do twimg — 'x' sem vídeo não vira reel);
 *   • tema de IA pelos sinais que JÁ existem: domainSignals().techScore > 0
 *     (vocabulário M-203 sobre título + autor) OU autor da watchlist curada
 *     de contas de IA (um post do @OpenAI só com link/emoji ainda é IA).
 * "Tendência" já vem da descoberta: janela 48h + pisos de views/likes + juiz.
 */
export function isXTrendCandidate(c: {
  sourcePlatform?: string | null;
  videoUrl?: string | null;
  title?: string | null;
  author?: string | null;
}): boolean {
  if (c.sourcePlatform !== "x") return false;
  if (!c.videoUrl) return false;
  const handle = (c.author ?? "").trim().replace(/^@/, "").toLowerCase();
  if (handle && WATCHLIST_HANDLES.has(handle)) return true;
  return domainSignals(c.title ?? null, c.author ?? null).techScore > 0;
}

/**
 * Loga e devolve true quando a lane deve ser pulada para esta conta. Uma
 * linha padronizada '[x-trends-only] pulado: <lane>' (pedido do orquestrador)
 * para a auditoria achar todos os cortes com um grep só.
 */
export function xTrendsSkipLine(lane: string): string {
  return `[x-trends-only] pulado: ${lane}`;
}

/**
 * PURA — instante de corte para SEGURAR a fila já aprovada do dono.
 *
 * Por que precisa de um instante: `publications` não tem coluna de origem, então
 * um post manual aprovado pelo dono (post-custom, /radar manual) é
 * indistinguível de um post automático de outra lane. Os cortes a montante
 * garantem que, depois da virada, NENHUMA lane automática cria post não-X para
 * o dono — logo, tudo que é não-X e foi criado DEPOIS do instante é manual e
 * publica; o que é não-X e foi criado ANTES é sobra de lane automática e fica
 * segurado (continua 'approved', nada é apagado — volta a sair se a flag for
 * desligada ou o instante removido).
 *
 * Retorna null (não segura nada) quando: flag off, sem dono definido, ou env
 * ausente/ inválida.
 */
export function xTrendsHoldSince(
  env: Record<string, string | undefined> = process.env
): { ownerId: string; since: Date } | null {
  if (!xTrendsOnlyEnabled()) return null;
  const ownerId = radarOwnerId(env);
  if (!ownerId) return null;
  const raw = env[X_TRENDS_ONLY_SINCE_ENV]?.trim();
  if (!raw) return null;
  const since = new Date(raw);
  if (Number.isNaN(since.getTime())) {
    console.warn(
      `[env] valor inesperado em ${X_TRENDS_ONLY_SINCE_ENV}=${raw} (não é data ISO) — fila do dono não será segurada`
    );
    return null;
  }
  return { ownerId, since };
}

/**
 * PURA — esta publicação aprovada deve ser SEGURADA (não publicada agora)?
 * Espelho em memória do filtro SQL do publish-approved (testável sem banco).
 */
export function shouldHoldForXTrendsOnly(
  pub: { userId: string; createdAt: Date; linkedToXCandidate: boolean },
  hold: { ownerId: string; since: Date } | null
): boolean {
  if (!hold) return false;
  if (pub.userId !== hold.ownerId) return false;
  if (pub.linkedToXCandidate) return false;
  return pub.createdAt.getTime() < hold.since.getTime();
}
