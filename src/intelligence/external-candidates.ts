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
//
// Fase 14 (1g) — a RELEITURA POR ID também serve à montagem do tweet-reel da
// conta do dono (relerPostDoX, no fim do arquivo): o post é relido antes do
// download, para não montar vídeo que saiu do ar. Lá a pergunta é outra — o
// post ainda existe? com quantas views? —, a régua do radar não se aplica e
// só o "não existe"/"privado" EXPLÍCITO nas duas rotas do fxtwitter,
// confirmado pelo syndication do próprio X, conta como fora do ar.
import { z } from "zod";
import type { RadarCandidate } from "./viral-radar.js";
import { mapFxTimeline, X_WATCHLIST_WINDOW_HOURS } from "./x-watchlist.js";
import { envFlag, envInt } from "../config/env.js";
import { statusIdDoLinkDoX } from "./radar-prescore.js";

/** Teto de itens por disparo (a ponte manda no máximo ~6 queries × poucos). */
export const MAX_EXTERNAL_ITEMS = 50;

/** User-Agent das leituras do fxtwitter (o mesmo da watchlist) e do syndication do X. */
const FX_USER_AGENT = "PostadorAutomatico/1.0 (radar de virais)";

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
        headers: { "User-Agent": FX_USER_AGENT },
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

// ============================================================
// Fase 14 (1g) — CONFERÊNCIA DO POST NA MONTAGEM
//
// O tweet-reel do dono é montado horas — às vezes dias — depois da
// descoberta. Antes de pagar o download e a montagem (máquina large-1x), a
// task (trigger/assemble-tweet-reel.ts) relê o post pelo id do link: ainda
// está no ar? com quantas views e curtidas? A idade real (data do id) é
// conferida na própria task, com a régua da fila do dono (item 1e); o destino
// do candidato sai de destinoDaConferencia.
//
// PROVA FORTE PARA "FORA DO AR". A leitura por id falha de vez em quando, e o
// null de mapFxStatusToCandidate quer dizer "não serve de candidato" (sem
// vídeo, acima de 300 s, fora da régua) — não que o post saiu do ar. Só conta
// como fora do ar a resposta EXPLÍCITA de que o post não existe ou é privado
// nas duas rotas do fxtwitter (/status e /2/status), CONFIRMADA pelo
// syndication do próprio X. MEDIDO em 02/12/2026 (GETs de diagnóstico, de um
// IP residencial):
//   • post que existe: as duas rotas respondem 200 em ~0,4 s — /status com
//     {code: 200, message: "OK", tweet: {…}} (reposts em `retweets`) e
//     /2/status com {status: {…}, thread, author, code: 200} (`reposts`);
//   • id que não existe (dois ids testados): as duas respondem 404 em 1,2 a
//     2,2 s — /status com {"code":404,"message":"NOT_FOUND","tweet":null} e
//     /2/status com {"status":null,"thread":null,"author":null,"code":404},
//     sem `message`.
// Post privado não foi medido (não havia um à mão): o fxtwitter o responde
// como PRIVATE_TWEET, código 401, e vale a mesma regra com o 401. Qualquer
// outra resposta — timeout, 5xx, o 404 de corpo {"code":404,"results":[]}
// das timelines, JSON estranho — é falha de leitura: a montagem segue.
//
// Revisão do 1g — AS DUAS ROTAS NÃO SÃO INDEPENDENTES. No código do fxtwitter
// (FxEmbed, lido em 02/12/2026) as duas chamam a mesma constructTwitterThread,
// e quando a consulta dele ao X falha (as variantes do GraphQL falham, o X
// responde `errors` de limite de taxa, uma exceção) ela devolve o mesmo corpo
// do id que não existe: byte a byte o 404 acima, nas duas rotas. Uma janela
// de falha fxtwitter→X dispensaria post no ar, e de vez (a descoberta não o
// grava de novo). Por isso o "não existe" das duas rotas só vale confirmado
// pelo SYNDICATION do X (cdn.syndication.twimg.com/tweet-result, o que os
// sites usam para embutir post: outro servidor, que essa falha não alcança),
// lido junto com a /2/status. MEDIDO em 02/12/2026: post no ar = 200 com o
// post em JSON (`__typename: "Tweet"`, o id em `id_str`); id que não existe =
// 404 (página HTML); sem o token = 200 com `{}` e token errado = 200 com o
// post (nenhum dos dois vira "não existe"). O syndication mostrando o post
// desfaz o "não existe" do fxtwitter: no ar. Também contam como "não está no
// ar" o aviso do X no lugar do post (tombstone) na rota do fxtwitter — com o
// motivo deleted, suspended ou private: falha de consulta não gera aviso; o
// 'unavailable' (post sensível ou genérico) segue como falha — e o
// `TweetTombstone` do syndication.
//
// TEMPO: cada leitura tem RELEITURA_TIMEOUT_MS e são no máximo três, em duas
// rodadas (~10 s): a /status; depois a /2/status e, só quando a /status disse
// que o post saiu do ar, o syndication, AO MESMO TEMPO. Quando a 1ª nem chega
// a responder (timeout, erro de rede: o fxtwitter está fora), nada mais é
// tentado — a conferência nunca segura a montagem.
// ============================================================

/**
 * A conferência do post na montagem do tweet-reel do dono está ligada?
 * RADAR_PRECHECK, default ON; off = a montagem é a de antes do item 1g.
 */
export function radarPrecheckEnabled(): boolean {
  return envFlag("RADAR_PRECHECK", true);
}

/** Timeout de CADA leitura da conferência (duas rodadas: ~10 s no total). */
export const RELEITURA_TIMEOUT_MS = 5_000;

/** Os dois caminhos do post por id no fxtwitter: a API antiga e a /2. */
export type CaminhoDoPost = "status" | "2/status";

/** De onde o post é relido: os dois caminhos do fxtwitter e o syndication do X. */
type FonteDoPost = CaminhoDoPost | "syndication";

/** Como cada fonte aparece nas leituras do log (e no fail_reason). */
const ROTULO_DA_FONTE: Record<FonteDoPost, string> = {
  status: "/status",
  "2/status": "/2/status",
  syndication: "syndication",
};

/**
 * Motivos do aviso do X no lugar do post (tombstone do fxtwitter) que provam
 * que ele não está no ar: removido, de conta suspensa, de conta privada. O
 * 'unavailable' (post sensível ou genérico) e o 'blocked' (bloqueio de quem
 * lê) não provam.
 */
const MOTIVOS_DO_AVISO = ["deleted", "suspended", "private"] as const;
type MotivoDoAviso = (typeof MOTIVOS_DO_AVISO)[number];

/**
 * Como a fonte disse que o post não está no ar: o NOT_FOUND (404) ou o
 * PRIVATE_TWEET (401) do fxtwitter — o 404 do syndication também é
 * NOT_FOUND —, ou o aviso do X no lugar do post: `tombstone (…)` no
 * fxtwitter, `TweetTombstone` no syndication.
 */
export type MarcaForaDoAr =
  | "NOT_FOUND"
  | "PRIVATE_TWEET"
  | `tombstone (${MotivoDoAviso})`
  | "TweetTombstone";

/** O que UMA leitura do post por id respondeu. */
export type LeituraDoPost =
  | { tipo: "post"; views: number | null; likes: number | null }
  | { tipo: "fora-do-ar"; marca: MarcaForaDoAr }
  /** `respondeu` falso: nem resposta HTTP houve (timeout, erro de rede). */
  | { tipo: "falha"; motivo: string; respondeu: boolean };

/** Views lidas: número positivo. 0 ou ausente = a fonte não mandou (a regra do item 1c). */
function viewsLidas(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

/** Curtidas lidas: número não negativo; o resto = não veio. */
function curtidasLidas(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

/**
 * O motivo do aviso do X no lugar do post (o tombstone do fxtwitter:
 * `{type: "tombstone", reason, id, …}`) quando ele prova que o post não está
 * no ar; null no resto — inclusive aviso de OUTRO post.
 */
function motivoDoAviso(post: unknown, statusId: string): MotivoDoAviso | null {
  if (post === null || typeof post !== "object" || Array.isArray(post)) return null;
  const { type, reason, id } = post as { type?: unknown; reason?: unknown; id?: unknown };
  if (type !== "tombstone") return null;
  if (id !== undefined && id !== null && String(id) !== statusId) return null;
  return MOTIVOS_DO_AVISO.find((m) => m === reason) ?? null;
}

/**
 * PURA — o que UMA resposta do fxtwitter ao post por id diz. O post vem em
 * `tweet` na API antiga (/status) e em `status` na /2 (/2/status).
 *
 * Fora do ar só com o "não existe"/"privado" EXPLÍCITO: HTTP 404 (ou 401)
 * igual ao `code` do corpo, o post presente e vazio (`null`, não ausente) e,
 * na API antiga, a mensagem NOT_FOUND (ou PRIVATE_TWEET) — a /2 responde sem
 * mensagem. Ou, com o 404, o aviso do X no lugar do post (tombstone) com o
 * motivo deleted, suspended ou private (revisão do 1g: é o que a /2 responde
 * para post removido ou de conta suspensa). Resposta com o post de OUTRO id é
 * falha: os números não seriam deste post.
 *
 * O "não existe" daqui sozinho não prova nada: as duas rotas devolvem o mesmo
 * 404 quando a consulta do fxtwitter ao X falha (ver relerPostDoX).
 */
export function lerRespostaDoPost(
  caminho: CaminhoDoPost,
  httpStatus: number,
  corpo: unknown,
  statusId: string
): LeituraDoPost {
  const r =
    corpo !== null && typeof corpo === "object" && !Array.isArray(corpo)
      ? (corpo as Record<string, unknown>)
      : null;
  if (!r) return { tipo: "falha", motivo: `HTTP ${httpStatus} sem JSON`, respondeu: true };
  const chave = caminho === "status" ? "tweet" : "status";
  const post = r[chave];
  if (httpStatus === 200 && r.code === 200 && post !== null && typeof post === "object") {
    const { id, views, likes } = post as { id?: unknown; views?: unknown; likes?: unknown };
    if (id !== undefined && String(id) !== statusId) {
      return { tipo: "falha", motivo: "HTTP 200 com outro post", respondeu: true };
    }
    return { tipo: "post", views: viewsLidas(views), likes: curtidasLidas(likes) };
  }
  const marca: MarcaForaDoAr | null =
    httpStatus === 404 ? "NOT_FOUND" : httpStatus === 401 ? "PRIVATE_TWEET" : null;
  if (
    marca !== null &&
    r.code === httpStatus &&
    post === null &&
    (r.message === marca || (caminho === "2/status" && r.message === undefined))
  ) {
    return { tipo: "fora-do-ar", marca };
  }
  const aviso = httpStatus === 404 && r.code === 404 ? motivoDoAviso(post, statusId) : null;
  if (aviso !== null) return { tipo: "fora-do-ar", marca: `tombstone (${aviso})` };
  const mensagem = typeof r.message === "string" ? ` ${r.message.slice(0, 60)}` : "";
  return { tipo: "falha", motivo: `HTTP ${httpStatus}${mensagem}`, respondeu: true };
}

/**
 * PURA — o token que o syndication do X pede junto do id: a mesma conta que
 * os embeds públicos fazem (o `Number` arredonda o id, e é assim que o X
 * espera). MEDIDO em 02/12/2026: sem o token o syndication responde `{}`.
 */
export function tokenDoSyndication(statusId: string): string {
  return ((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

/**
 * PURA — o que a resposta do syndication do X ao post por id diz (formatos
 * MEDIDOS em 02/12/2026, no comentário da seção): 404 = não existe; 200 com
 * `TweetTombstone` = o aviso do X no lugar do post; 200 com o post deste id
 * = no ar. Os números não saem daqui (o syndication não traz views). O resto
 * — `{}` sem o post, outro id, 5xx, limite de taxa, corpo que não é JSON — é
 * falha.
 */
export function lerRespostaDoSyndication(
  httpStatus: number,
  corpo: unknown,
  statusId: string
): LeituraDoPost {
  if (httpStatus === 404) return { tipo: "fora-do-ar", marca: "NOT_FOUND" };
  const r =
    corpo !== null && typeof corpo === "object" && !Array.isArray(corpo)
      ? (corpo as Record<string, unknown>)
      : null;
  if (!r) return { tipo: "falha", motivo: `HTTP ${httpStatus} sem JSON`, respondeu: true };
  if (httpStatus === 200 && r.__typename === "TweetTombstone") {
    return { tipo: "fora-do-ar", marca: "TweetTombstone" };
  }
  if (httpStatus === 200 && r.__typename === "Tweet" && String(r.id_str) === statusId) {
    return { tipo: "post", views: null, likes: null };
  }
  return { tipo: "falha", motivo: `HTTP ${httpStatus} sem o post`, respondeu: true };
}

/** Endereço da leitura do post por id em cada fonte. */
function enderecoDaLeitura(fonte: FonteDoPost, statusId: string): string {
  return fonte === "syndication"
    ? `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&token=${tokenDoSyndication(statusId)}`
    : `https://api.fxtwitter.com/${fonte}/${statusId}`;
}

/** Lê o post por UMA fonte (um caminho do fxtwitter ou o syndication do X). Nunca lança. */
async function lerPostPorId(
  fonte: FonteDoPost,
  statusId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<LeituraDoPost> {
  let res: Response;
  try {
    res = await fetchImpl(enderecoDaLeitura(fonte, statusId), {
      headers: { "User-Agent": FX_USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const nome = err instanceof Error ? err.name : "erro";
    return { tipo: "falha", motivo: `sem resposta (${nome})`, respondeu: false };
  }
  let corpo: unknown = null;
  try {
    corpo = JSON.parse(await res.text());
  } catch {
    // Corpo que não é JSON (ou que não chegou inteiro): falha de leitura — e,
    // no syndication, o 404 do id que não existe (vem em HTML).
  }
  return fonte === "syndication"
    ? lerRespostaDoSyndication(res.status, corpo, statusId)
    : lerRespostaDoPost(fonte, res.status, corpo, statusId);
}

/** Uma leitura em poucas palavras, para o log. */
function resumoDaLeitura(l: LeituraDoPost): string {
  if (l.tipo === "post") {
    return l.views === null && l.likes === null
      ? "no ar"
      : `no ar (${l.views ?? "?"} views, ${l.likes ?? "?"} curtidas)`;
  }
  return l.tipo === "fora-do-ar" ? l.marca : l.motivo;
}

/** O que a releitura do post concluiu. `leituras`: cada leitura feita, para o log. */
export type ReleituraDoPost =
  /** O link não é de post do X: nada foi lido. */
  | { estado: "sem-id" }
  /**
   * O post respondeu: os números são da rota do fxtwitter que o trouxe —
   * vazios quando só o syndication do X o mostrou (o fxtwitter é que falhou).
   */
  | { estado: "no-ar"; views: number | null; likes: number | null; leituras: string[] }
  /** As duas rotas do fxtwitter E o syndication do X: o post não está no ar. */
  | { estado: "fora-do-ar"; leituras: string[] }
  /** Qualquer outra coisa: a montagem segue como se não tivesse relido. */
  | { estado: "sem-resposta"; leituras: string[] };

/**
 * Relê o post do X pelo id do link (x.com, twitter.com ou espelho de embed —
 * o mesmo id que dá a idade real, statusIdDoLinkDoX):
 *   1. /status do fxtwitter: trouxe o post → no ar, com os números dessa
 *      leitura; nem respondeu (timeout, rede) → sem resposta, e para aqui;
 *   2. ao mesmo tempo, a /2/status e — só quando a /status disse que o post
 *      não está no ar — o syndication do X: a /2 trouxe o post → no ar, com
 *      os números dela; o syndication mostrou o post → no ar, sem números;
 *      as TRÊS com o "não está no ar" explícito → fora do ar; qualquer outra
 *      combinação → sem resposta.
 * As duas rotas do fxtwitter falham JUNTAS e com o mesmo 404 do id que não
 * existe quando a consulta dele ao X falha — sem o syndication, uma janela de
 * falha do fxtwitter dispensaria post no ar. No máximo três requisições de
 * `timeoutMs` (default RELEITURA_TIMEOUT_MS), em duas rodadas. Nunca lança.
 */
export async function relerPostDoX(
  link: string | null | undefined,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<ReleituraDoPost> {
  const leituras: string[] = [];
  try {
    const statusId = link ? statusIdDoLinkDoX(link) : null;
    if (!statusId) return { estado: "sem-id" };
    const fetchImpl = opts.fetchImpl ?? fetch;
    const timeoutMs = opts.timeoutMs ?? RELEITURA_TIMEOUT_MS;
    const ler = (fonte: FonteDoPost): Promise<LeituraDoPost> =>
      lerPostPorId(fonte, statusId, fetchImpl, timeoutMs);
    // No log, cada leitura na ordem das fontes (não na de chegada).
    const anotar = (fonte: FonteDoPost, leitura: LeituraDoPost): void => {
      leituras.push(`${ROTULO_DA_FONTE[fonte]}: ${resumoDaLeitura(leitura)}`);
    };
    const primeira = await ler("status");
    anotar("status", primeira);
    if (primeira.tipo === "post") {
      return { estado: "no-ar", views: primeira.views, likes: primeira.likes, leituras };
    }
    // Sem resposta nenhuma, o fxtwitter está fora: o resto só atrasaria a montagem.
    if (primeira.tipo === "falha" && !primeira.respondeu) {
      return { estado: "sem-resposta", leituras };
    }
    // A confirmação no syndication só serve quando a 1ª disse "não está no ar"
    // (sem ela nada é dispensado), e sai junto com a 2ª: o teto segue ~10 s.
    const [segunda, confirmacao] = await Promise.all([
      ler("2/status"),
      primeira.tipo === "fora-do-ar" ? ler("syndication") : null,
    ]);
    anotar("2/status", segunda);
    if (confirmacao) anotar("syndication", confirmacao);
    if (segunda.tipo === "post") {
      return { estado: "no-ar", views: segunda.views, likes: segunda.likes, leituras };
    }
    // O próprio X mostra o post: quem falhou foi o fxtwitter.
    if (confirmacao?.tipo === "post") {
      return { estado: "no-ar", views: null, likes: null, leituras };
    }
    if (segunda.tipo === "fora-do-ar" && confirmacao?.tipo === "fora-do-ar") {
      return { estado: "fora-do-ar", leituras };
    }
    return { estado: "sem-resposta", leituras };
  } catch (err) {
    leituras.push(`erro inesperado (${err instanceof Error ? err.name : "erro"})`);
    return { estado: "sem-resposta", leituras };
  }
}

/** Começo do fail_reason do candidato que a conferência da montagem dispensou. */
export const PRECHECK_FAIL_PREFIX = "conferência da montagem";

/** O que a montagem faz com o candidato depois da conferência do post. */
export type DestinoDaConferencia =
  /** Monta. `motivo` só existe no clique manual: o que dispensaria (vai só para o log). */
  | { acao: "seguir"; motivo: string | null; linha: string }
  /** O candidato vira 'dismissed' com `motivo` em fail_reason, e nada é montado. */
  | { acao: "dispensar"; motivo: string; linha: string };

/** Horas com uma casa, à brasileira ("72,4 h"). */
function horas(h: number): string {
  return `${h.toFixed(1).replace(".", ",")} h`;
}

/**
 * PURA — o destino do candidato depois da conferência. Dispensa quando a idade
 * real do post passou do teto da fila automática ou quando as duas leituras
 * disseram que ele está fora do ar; segue em todo o resto — falha de leitura
 * inclusive. O clique manual no /radar NUNCA é dispensado: o motivo vai só
 * para o log. `linha` é a linha de log da conferência.
 */
export function destinoDaConferencia(i: {
  /** Montagem pedida pelo painel /radar (payload sem requestedStatus). */
  manual: boolean;
  /**
   * Idade do post em horas — a real (data do id do link); com
   * RADAR_REAL_AGE=off, a da descoberta. null = sem data nenhuma.
   */
  idadeH: number | null;
  /**
   * Teto da fila automática (RADAR_MAX_TWEET_AGE_HOURS); 0 = sem teto — e é
   * 0 também com RADAR_REAL_AGE=off (a régua do item 1e).
   */
  idadeMaximaH: number;
  /** A releitura; null = não relido. */
  releitura: ReleituraDoPost | null;
}): DestinoDaConferencia {
  const motivos: string[] = [];
  if (i.idadeH !== null && i.idadeMaximaH > 0 && i.idadeH > i.idadeMaximaH) {
    motivos.push(
      `post com ${horas(i.idadeH)} de idade real, acima do teto de ${i.idadeMaximaH} h da fila automática`
    );
  }
  if (i.releitura?.estado === "fora-do-ar") {
    motivos.push(`post fora do ar no X, removido ou privado (${i.releitura.leituras.join(" · ")})`);
  }
  const motivo = motivos.length > 0 ? `${PRECHECK_FAIL_PREFIX}: ${motivos.join("; ")}` : null;
  const releitura = !i.releitura
    ? "não relido"
    : i.releitura.estado === "sem-id"
      ? "link sem id de post do X"
      : `${i.releitura.estado} (${i.releitura.leituras.join(" · ")})`;
  // Com teto, a idade é a real (o teto só vale com RADAR_REAL_AGE ligada).
  const idade =
    i.idadeH === null
      ? "idade desconhecida"
      : i.idadeMaximaH > 0
        ? `${horas(i.idadeH)} de idade real (teto ${i.idadeMaximaH} h)`
        : `${horas(i.idadeH)} de idade (sem teto)`;
  const base = `Fase 14 (1g) conferência do post — releitura: ${releitura}; ${idade}`;
  if (motivo && !i.manual) {
    return { acao: "dispensar", motivo, linha: `${base} → dispensado: ${motivo}` };
  }
  return {
    acao: "seguir",
    motivo,
    linha: motivo
      ? `${base} → clique manual no /radar, só registro (${motivo}); a montagem segue`
      : `${base} → a montagem segue`,
  };
}
