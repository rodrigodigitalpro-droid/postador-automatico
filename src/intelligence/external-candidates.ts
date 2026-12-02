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
// só o "não existe"/"privado" EXPLÍCITO, nas duas leituras, conta como fora
// do ar.
import { z } from "zod";
import type { RadarCandidate } from "./viral-radar.js";
import { mapFxTimeline, X_WATCHLIST_WINDOW_HOURS } from "./x-watchlist.js";
import { envFlag, envInt } from "../config/env.js";
import { statusIdDoLinkDoX } from "./radar-prescore.js";

/** Teto de itens por disparo (a ponte manda no máximo ~6 queries × poucos). */
export const MAX_EXTERNAL_ITEMS = 50;

/** User-Agent das leituras do fxtwitter (o mesmo da watchlist). */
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
// como fora do ar a resposta EXPLÍCITA de que o post não existe ou é privado,
// nas DUAS leituras, por caminhos diferentes (/status e /2/status). MEDIDO em
// 02/12/2026 (GETs de diagnóstico, de um IP residencial):
//   • post que existe: as duas respondem 200 em ~0,4 s — /status com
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
// TEMPO: cada leitura tem RELEITURA_TIMEOUT_MS e são no máximo duas (~10 s).
// Quando a 1ª nem chega a responder (timeout, erro de rede: o fxtwitter está
// fora), a 2ª não é tentada — a conferência nunca segura a montagem.
// ============================================================

/**
 * A conferência do post na montagem do tweet-reel do dono está ligada?
 * RADAR_PRECHECK, default ON; off = a montagem é a de antes do item 1g.
 */
export function radarPrecheckEnabled(): boolean {
  return envFlag("RADAR_PRECHECK", true);
}

/** Timeout de CADA leitura da conferência (no máximo duas: ~10 s no total). */
export const RELEITURA_TIMEOUT_MS = 5_000;

/** Os dois caminhos do post por id no fxtwitter: a API antiga e a /2. */
export type CaminhoDoPost = "status" | "2/status";

/** O post não existe (404) ou é privado (401), como o fxtwitter escreve. */
export type MarcaForaDoAr = "NOT_FOUND" | "PRIVATE_TWEET";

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
 * PURA — o que UMA resposta do fxtwitter ao post por id diz. O post vem em
 * `tweet` na API antiga (/status) e em `status` na /2 (/2/status).
 *
 * Fora do ar só com o "não existe"/"privado" EXPLÍCITO: HTTP 404 (ou 401)
 * igual ao `code` do corpo, o post presente e vazio (`null`, não ausente) e,
 * na API antiga, a mensagem NOT_FOUND (ou PRIVATE_TWEET) — a /2 responde sem
 * mensagem. Resposta com o post de OUTRO id é falha: os números não seriam
 * deste post.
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
  const mensagem = typeof r.message === "string" ? ` ${r.message.slice(0, 60)}` : "";
  return { tipo: "falha", motivo: `HTTP ${httpStatus}${mensagem}`, respondeu: true };
}

/** Lê o post por UM caminho do fxtwitter. Nunca lança. */
async function lerPostPorId(
  caminho: CaminhoDoPost,
  statusId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<LeituraDoPost> {
  let res: Response;
  try {
    res = await fetchImpl(`https://api.fxtwitter.com/${caminho}/${statusId}`, {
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
    // Corpo que não é JSON (ou que não chegou inteiro): falha de leitura.
  }
  return lerRespostaDoPost(caminho, res.status, corpo, statusId);
}

/** Uma leitura em poucas palavras, para o log. */
function resumoDaLeitura(l: LeituraDoPost): string {
  if (l.tipo === "post") return `no ar (${l.views ?? "?"} views, ${l.likes ?? "?"} curtidas)`;
  return l.tipo === "fora-do-ar" ? l.marca : l.motivo;
}

/** O que a releitura do post concluiu. `leituras`: cada leitura feita, para o log. */
export type ReleituraDoPost =
  /** O link não é de post do X: nada foi lido. */
  | { estado: "sem-id" }
  /** O post respondeu (por um dos caminhos): os números são dessa leitura. */
  | { estado: "no-ar"; views: number | null; likes: number | null; leituras: string[] }
  /** As DUAS leituras disseram que o post não existe ou é privado. */
  | { estado: "fora-do-ar"; leituras: string[] }
  /** Qualquer outra coisa: a montagem segue como se não tivesse relido. */
  | { estado: "sem-resposta"; leituras: string[] };

/**
 * Relê o post do X pelo id do link (x.com, twitter.com ou espelho de embed —
 * o mesmo id que dá a idade real, statusIdDoLinkDoX), pelos dois caminhos do
 * fxtwitter quando é preciso:
 *   1. /status: trouxe o post → no ar, com os números dessa leitura;
 *   2. /2/status, só quando a 1ª não trouxe o post e CHEGOU A RESPONDER:
 *      trouxe o post → no ar; as duas com o "não existe"/"privado" explícito
 *      → fora do ar; qualquer outra combinação → sem resposta.
 * No máximo duas requisições de `timeoutMs` (default RELEITURA_TIMEOUT_MS).
 * Nunca lança.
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
    const ler = async (caminho: CaminhoDoPost): Promise<LeituraDoPost> => {
      const leitura = await lerPostPorId(caminho, statusId, fetchImpl, timeoutMs);
      leituras.push(`/${caminho}: ${resumoDaLeitura(leitura)}`);
      return leitura;
    };
    const primeira = await ler("status");
    if (primeira.tipo === "post") {
      return { estado: "no-ar", views: primeira.views, likes: primeira.likes, leituras };
    }
    // Sem resposta nenhuma, o fxtwitter está fora: a 2ª só atrasaria a montagem.
    if (primeira.tipo === "falha" && !primeira.respondeu) {
      return { estado: "sem-resposta", leituras };
    }
    const segunda = await ler("2/status");
    if (segunda.tipo === "post") {
      return { estado: "no-ar", views: segunda.views, likes: segunda.likes, leituras };
    }
    if (primeira.tipo === "fora-do-ar" && segunda.tipo === "fora-do-ar") {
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
