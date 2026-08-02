// src/intelligence/bluesky-discovery.ts
//
// M-195 — DESCOBERTA NO BLUESKY (AT Protocol): fonte aberta de posts virais de
// IA com suporte nativo a VIDEO — a mais valiosa das fontes do mandato do
// fundador (02/08/2026: "sempre busque pela relevância, independente da fonte").
//
// PORQUÊ O BLUESKY:
//   • AT Protocol é público: app.bsky.feed.searchPosts retorna posts com
//     engajamento REAL (likeCount + repostCount + replyCount) e data (createdAt
//     no record + indexedAt no indexador).
//   • VIDEO NATIVO: embed.video#view entrega `playlist` (URL HLS/MP4) e
//     `thumbnail` diretamente — sem proxy, sem resolução extra. Post com vídeo
//     é o formato prioritário do Postador (M-193).
//   • Busca por KEYWORD: não depende de watchlist fixa de contas — cumpre o
//     mandato de "não ter fontes fixas" (M-194/M-195).
//
// AUTENTICAÇÃO: o lexicon oficial de searchPosts (atproto/lexicons/app/bsky/
// feed/searchPosts.json) diz "may require authentication for some providers".
// O endpoint público (public.api.bsky.app) retornou 403 do Brasil em teste
// direto (02/08/2026, BunnyCDN geo-block). Por isso o módulo usa o appview
// autenticado quando BLUESKY_APP_PASSWORD está presente, e tenta o público
// sem auth como fallback — graceful degradation em ambos os casos.
//
// CAMPOS CONFIRMADOS na documentação oficial (lexicons do repositório
// bluesky-social/atproto no GitHub):
//   • PostView: uri, cid, author (handle, displayName, avatar), record (unknown
//     = app.bsky.feed.post com text e createdAt), indexedAt, likeCount,
//     repostCount, replyCount, quoteCount, embed
//   • app.bsky.embed.video#view: playlist (URI), thumbnail (URI), alt, cid
//   • app.bsky.embed.images#view: images[].thumb (URI), images[].fullsize (URI)
//   • app.bsky.feed.post (record): text, createdAt, reply (reply.root/parent),
//     embed, langs
//
// CAMPO NÃO CONFIRMADO (incerteza declarada — campo inventado quebra em prod):
//   • O campo exato de `$type` no `embed` objeto (o discriminador de union):
//     o lexicon define o embed como union de tipos, mas não especifica o valor
//     literal do `$type` string — confirmado via leitura de código do SDK TS
//     do Bluesky, que usa "$type": "app.bsky.embed.video#view" para vídeo.
//     Implementamos verificando TANTO o $type QUANTO a presença de `playlist`
//     (field-presence fallback) — assim funciona mesmo que o $type mude de caso.
//   • O campo `audioUrl` para vídeos do Bluesky: a playlist é HLS (.m3u8) e
//     pode conter trilhas combinadas de áudio+vídeo — NÃO há campo separado de
//     áudio no lexicon. Setamos audioUrl=null; o pipeline de download decide.
//
// ANTI-SSRF: URLs de mídia só são aceitas se o hostname terminar em domínio
// CONFIRMADO da infra do Bluesky/AT Protocol (CDN de vídeo: video.bsky.app /
// video.cdn.bsky.app; imagens: cdn.bsky.app). A lista é conservadora; URL
// fora dela é descartada — nunca servida pra download cego.
//
// GRACEFUL DEGRADATION: qualquer erro de rede ou resposta inesperada da API
// gera log legível e retorna lista vazia — nunca derruba a varredura geral.
//
// TIMEOUT: AbortSignal.timeout em todo fetch externo (padrão da casa).
//
// PORTUGUES: comentários explicam o PORQUÊ e citam casos reais.

import type { RadarCandidate } from "./viral-radar.js";
import { envInt } from "../config/env.js";

// ============================================================
// CONSTANTES E TIPOS
// ============================================================

/** Base pública do appview do Bluesky (geo-bloqueada no BR pelo BunnyCDN,
 * mas mantida como fallback — pode funcionar em outros ambientes). */
const BSKY_PUBLIC_BASE = "https://public.api.bsky.app";

/** Endpoint autenticado do Bluesky (requer app password). */
const BSKY_AUTH_BASE = "https://bsky.social";

/** User-Agent próprio — boa prática de API (identifica o projeto). */
const BSKY_USER_AGENT = "PostadorAutomatico/1.0 (radar de virais)";

/**
 * Hostnames permitidos para URLs de mídia (anti-SSRF).
 * Confirmados como CDN oficial do Bluesky/AT Protocol:
 *   • video.bsky.app — streaming de vídeo (playlist HLS)
 *   • video.cdn.bsky.app — variante de CDN do vídeo
 *   • cdn.bsky.app — imagens (avatares, thumbnails)
 * Qualquer URL fora desta lista é DESCARTADA, nunca servida para download.
 */
const BSKY_SAFE_MEDIA_RE = /(^|\.)(?:video\.bsky\.app|video\.cdn\.bsky\.app|cdn\.bsky\.app)$/i;

/** Janela de frescor: post mais velho que isso não é "em alta agora". */
export const BSKY_WINDOW_HOURS = 48;

/** Teto de engajamento mínimo (env BLUESKY_MIN_ENGAGEMENT sobrepõe).
 * Score = likeCount + repostCount + replyCount (confirmados no PostView). */
export const BSKY_DEFAULT_MIN_ENGAGEMENT = 20;

/**
 * Queries padrão de busca (env BLUESKY_QUERIES sobrepõe, CSV).
 * Palavras-chave de alto sinal no nicho de IA em inglês — buscas em PT-BR
 * têm volume muito menor no Bluesky (predominância de usuários anglófonos).
 * sort=top já traz os mais engajados; as queries servem de filtro temático.
 */
export const BSKY_DEFAULT_QUERIES = [
  "artificial intelligence",
  "ChatGPT",
  "Claude AI",
  "Gemini AI",
  "OpenAI",
  "LLM agent",
  "AI video",
  "AI generated",
];

// ============================================================
// TIPOS INTERNOS (shape mínimo da API — só o que usamos)
// ============================================================

/**
 * Shape mínimo de um PostView do Bluesky (app.bsky.feed.defs#postView).
 * Confirmado no lexicon: uri, cid, author, record (unknown), indexedAt,
 * likeCount, repostCount, replyCount, quoteCount, embed.
 * NOTA: `record` é tipado como `unknown` no lexicon — fazemos cast defensivo.
 */
interface BskyPostView {
  uri?: string;
  cid?: string;
  author?: {
    handle?: string;
    displayName?: string;
    avatar?: string;
    did?: string;
  };
  /** Record do post: app.bsky.feed.post com text, createdAt, reply, embed.
   * Tipado como `unknown` no lexicon; fazemos cast defensivo. */
  record?: unknown;
  indexedAt?: string;
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
  /** Embed é uma union de tipos discriminados por $type. */
  embed?: BskyEmbed;
}

/** Record interno de um post (app.bsky.feed.post). Campos confirmados no
 * lexicon feed/post.json: text, createdAt, reply, embed, langs. */
interface BskyPostRecord {
  $type?: string;
  text?: string;
  createdAt?: string;
  reply?: {
    root?: { uri?: string };
    parent?: { uri?: string };
  };
  embed?: unknown;
  langs?: string[];
}

/** Union de embeds possíveis. O discriminador é $type (string AT Protocol).
 * Confirmados no lexicon defs.json:
 *   • app.bsky.embed.video#view — vídeo nativo
 *   • app.bsky.embed.images#view — imagens
 *   • app.bsky.embed.external#view — link externo (não usamos)
 *   • app.bsky.embed.record#view — repost/quote (não usamos aqui)
 * INCERTEZA: a presença de `playlist` é usada como fallback de detecção de
 * vídeo — caso o $type mude de convenção, o field-presence ainda detecta. */
interface BskyEmbed {
  $type?: string;
  /** Video#view: playlist HLS/MP4 (campo confirmado no embed/video.json). */
  playlist?: string;
  /** Video#view: thumbnail (campo confirmado no embed/video.json). */
  thumbnail?: string;
  /** Video#view: texto alternativo. */
  alt?: string;
  /** Images#view: array de imagens (campo confirmado no embed/images.json). */
  images?: Array<{
    thumb?: string;
    fullsize?: string;
    alt?: string;
  }>;
}

/** Resposta da busca (app.bsky.feed.searchPosts output). Confirmado:
 * posts array, cursor (opcional), hitsTotal (opcional, pode ser truncado). */
interface BskySearchPostsResponse {
  posts?: BskyPostView[];
  cursor?: string;
  hitsTotal?: number;
}

// ============================================================
// HELPERS PUROS (sem I/O — testáveis com fixture)
// ============================================================

/**
 * Verifica se uma URL de mídia é de domínio seguro (anti-SSRF).
 * Aceita apenas os CDNs confirmados do Bluesky/AT Protocol.
 * PURA — sem I/O.
 */
export function isSafeBskyMediaUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return BSKY_SAFE_MEDIA_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Extrai o record tipado do post (cast defensivo — `record` é `unknown`
 * no lexicon). Valida que é objeto antes de retornar. PURA.
 */
export function extractPostRecord(post: BskyPostView): BskyPostRecord | null {
  const r = post.record;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  return r as BskyPostRecord;
}

/**
 * Converte o AT URI (at://did:plc:.../app.bsky.feed.post/rkey) na URL pública
 * do post no bsky.app. Usa o handle do autor quando disponível (mais legível).
 * Formato: https://bsky.app/profile/<handle>/post/<rkey>
 * PURA — sem I/O.
 */
export function atUriToPostUrl(
  uri: string | undefined,
  handle: string | undefined
): string | null {
  if (!uri) return null;
  // AT URI: at://did:plc:xxxx/app.bsky.feed.post/rkey
  const m = uri.match(/^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/);
  if (!m) return null;
  const identity = handle?.trim() || m[1]; // handle preferido, fallback pra DID
  const rkey = m[2];
  return `https://bsky.app/profile/${identity}/post/${rkey}`;
}

/**
 * Detecta se o embed é de VÍDEO nativo do Bluesky.
 * Dupla verificação: $type OU presença do campo `playlist` (field-presence
 * fallback pra caso o $type mude de convenção — incerteza documentada).
 * PURA.
 */
export function embedIsVideo(embed: BskyEmbed | undefined): boolean {
  if (!embed) return false;
  if (embed.$type === "app.bsky.embed.video#view") return true;
  // Fallback: se tem `playlist` é quase certamente um embed de vídeo.
  return Boolean(embed.playlist);
}

/** Opções do mapeador — nowMs entra por parâmetro pra função ser PURA. */
export interface MapBskyPostsOptions {
  nowMs: number;
  windowHours?: number;
  minEngagement?: number;
  query?: string;
}

/**
 * Mapeia a resposta da API de busca do Bluesky em candidatos do radar.
 * PURA — recebe o JSON já parseado, retorna candidatos (sem I/O). Testável
 * com fixture. Espelha o padrão do mapFxTimeline (x-watchlist.ts).
 *
 * Filtros (em ordem):
 *   1. Tem URI válida (identificação canônica).
 *   2. Não é reply (record.reply presente → é resposta, não post original).
 *   3. Está na janela de frescor (createdAt do record, fallback indexedAt).
 *   4. Engajamento total >= piso (likes + reposts + replies — OR calibrado
 *      pra capturar posts de nichos com alto repost mas likes menores).
 *   5. Com vídeo do CDN oficial → sourcePlatform 'bluesky' (vídeo = reel).
 *   6. Sem vídeo mas com texto → sourcePlatform 'bluesky-text' (card).
 *
 * Score = engajamento total (likes + reposts + replies) — normalizado pelo
 * radar no M-194 (engajamento normalizado × decaimento por idade).
 */
export function mapBskyPosts(
  json: unknown,
  opts: MapBskyPostsOptions
): RadarCandidate[] {
  const resp = json as BskySearchPostsResponse;
  const posts = resp?.posts;
  if (!Array.isArray(posts)) return [];

  const windowMs = (opts.windowHours ?? BSKY_WINDOW_HOURS) * 3_600_000;
  const minEngagement =
    opts.minEngagement ?? envInt("BLUESKY_MIN_ENGAGEMENT", BSKY_DEFAULT_MIN_ENGAGEMENT);

  const out: RadarCandidate[] = [];

  for (const post of posts) {
    if (!post?.uri) continue;

    const record = extractPostRecord(post);
    // Reply = conversa, não post original — igual ao filtro de replying_to no X.
    if (record?.reply) continue;

    // Data preferida: createdAt do record (declarado pelo cliente).
    // Fallback: indexedAt (carimbo do indexador). Ambos confirmados nos lexicons.
    const dateStr = record?.createdAt ?? post.indexedAt;
    if (!dateStr) continue;
    const postMs = new Date(dateStr).getTime();
    if (!Number.isFinite(postMs) || opts.nowMs - postMs > windowMs) continue;

    // Engajamento total: likes + reposts + replies (campos confirmados no PostView).
    const likes = Number.isFinite(post.likeCount) ? Number(post.likeCount) : 0;
    const reposts = Number.isFinite(post.repostCount) ? Number(post.repostCount) : 0;
    const replies = Number.isFinite(post.replyCount) ? Number(post.replyCount) : 0;
    const engagement = likes + reposts + replies;
    if (engagement < minEngagement) continue;

    const handle = post.author?.handle;
    const sourceUrl = atUriToPostUrl(post.uri, handle);
    if (!sourceUrl) continue; // sem URL canônica não dá pra creditar/dedup

    const author = handle ? `@${handle}` : null;
    const text = record?.text?.trim() ?? null;

    // ---- CANDIDATO DE VÍDEO ----
    const embed = post.embed;
    if (embed && embedIsVideo(embed)) {
      const rawPlaylist = embed.playlist ?? null;
      // Anti-SSRF: só aceita URL do CDN oficial do Bluesky.
      const videoUrl = isSafeBskyMediaUrl(rawPlaylist) ? rawPlaylist : null;
      if (!videoUrl) {
        // Vídeo presente mas URL fora do CDN → descarta inteiro (não degrada
        // pra text — o post é sobre o vídeo; SSRF não negociável).
        continue;
      }
      const rawThumb = embed.thumbnail ?? null;
      const thumbnailUrl = isSafeBskyMediaUrl(rawThumb) ? rawThumb : null;

      out.push({
        sourcePlatform: "bluesky" as RadarCandidate["sourcePlatform"],
        sourceUrl,
        videoUrl,
        // Vídeo do Bluesky é HLS (playlist); sem campo de áudio separado no
        // lexicon — o pipeline de download trata a trilha embutida.
        audioUrl: null,
        title: text,
        author,
        score: engagement,
        thumbnailUrl,
        openDiscovery: true,
      });
      continue;
    }

    // ---- CANDIDATO DE TEXTO / IMAGEM ----
    // Imagem: pegamos o thumb da primeira imagem do CDN oficial (mesmo padrão
    // da foto no x-watchlist.ts). Campo confirmado no embed/images.json.
    let photoUrl: string | null = null;
    const imgs = embed?.images;
    if (Array.isArray(imgs) && imgs.length > 0) {
      const rawThumb = imgs[0].thumb ?? null;
      if (isSafeBskyMediaUrl(rawThumb)) photoUrl = rawThumb;
    }

    // Post sem texto útil (só embed sem texto) não vira card.
    if (!text || text.length < 30) continue;

    out.push({
      sourcePlatform: "bluesky-text" as RadarCandidate["sourcePlatform"],
      sourceUrl,
      videoUrl: null,
      audioUrl: null,
      title: text.slice(0, 3000), // mesmo cap do x-watchlist (guarda contra absurdo)
      author,
      score: engagement,
      thumbnailUrl: photoUrl,
      openDiscovery: true,
    });
  }

  return out;
}

// ============================================================
// AUTENTICAÇÃO (app password — grátis, cria em bsky.app/settings)
// ============================================================

/** Cache de token de sessão do Bluesky (evita criar sessão nova a cada run). */
let bskySessionCache: { token: string; did: string; expiresAt: number } | null =
  null;

/**
 * Cria (ou reutiliza do cache) uma sessão autenticada no Bluesky via
 * com.atproto.server.createSession. Requer BLUESKY_IDENTIFIER (handle ou email)
 * e BLUESKY_APP_PASSWORD (app password gerada em bsky.app/settings/app-passwords).
 *
 * Retorna null se as envs não estiverem presentes (modo público sem auth).
 * Falha de rede → null (graceful — a busca segue sem auth). Nunca lança.
 */
export async function getBskyToken(): Promise<string | null> {
  const identifier = process.env.BLUESKY_IDENTIFIER;
  const password = process.env.BLUESKY_APP_PASSWORD;
  if (!identifier || !password) return null;

  // Reutiliza token se ainda válido (margem de 5min antes da expiração).
  if (bskySessionCache && Date.now() < bskySessionCache.expiresAt) {
    return bskySessionCache.token;
  }

  try {
    const res = await fetch(
      `${BSKY_AUTH_BASE}/xrpc/com.atproto.server.createSession`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": BSKY_USER_AGENT,
        },
        body: JSON.stringify({ identifier, password }),
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      console.warn(
        `[bluesky-discovery] createSession respondeu ${res.status} — tentará busca sem auth`
      );
      return null;
    }
    const json = (await res.json()) as {
      accessJwt?: string;
      did?: string;
    };
    if (!json.accessJwt) return null;

    // Sessão do Bluesky dura ~2h; cacheia por 115min (margem de 5min).
    bskySessionCache = {
      token: json.accessJwt,
      did: json.did ?? "",
      expiresAt: Date.now() + 115 * 60 * 1000,
    };
    return json.accessJwt;
  } catch (err) {
    console.warn(
      `[bluesky-discovery] createSession falhou (${
        err instanceof Error ? err.message : String(err)
      }) — tentará busca sem auth`
    );
    return null;
  }
}

// ============================================================
// FETCHER COM I/O (busca por query no Bluesky)
// ============================================================

/** Opções da busca. */
export interface FetchBskyPostsOptions {
  queries?: string[];
  nowMs?: number;
  windowHours?: number;
  minEngagement?: number;
  limit?: number;
}

/**
 * Busca posts em alta sobre IA no Bluesky usando as queries dadas.
 * Cada query faz 1 chamada a app.bsky.feed.searchPosts com sort=top.
 * Tenta primeiro com auth (token do cache); cai pro endpoint público sem auth
 * se não houver credenciais ou se o token falhar.
 *
 * Falha POR QUERY é isolada (loga e segue). TODAS as queries falhando → log
 * destacado. Nunca lança.
 */
export async function fetchBskyDiscoveryCandidates(
  opts: FetchBskyPostsOptions = {}
): Promise<RadarCandidate[]> {
  const queries = opts.queries ?? BSKY_DEFAULT_QUERIES;
  const nowMs = opts.nowMs ?? Date.now();
  const windowHours = opts.windowHours ?? BSKY_WINDOW_HOURS;
  const minEngagement =
    opts.minEngagement ?? envInt("BLUESKY_MIN_ENGAGEMENT", BSKY_DEFAULT_MIN_ENGAGEMENT);
  // Limite por query: 100 é o máximo do endpoint; default 50 equilibra cobertura/quota.
  const limit = Math.min(
    100,
    Math.max(1, opts.limit ?? envInt("BLUESKY_SEARCH_LIMIT", 50))
  );

  // Janela: since = agora - windowHours (ISO datetime para o parâmetro `since`).
  const sinceDate = new Date(nowMs - windowHours * 3_600_000);
  const sinceIso = sinceDate.toISOString();

  // Tenta obter token (grátis — só precisa de app password).
  const token = await getBskyToken();
  const base = token ? BSKY_AUTH_BASE : BSKY_PUBLIC_BASE;
  // Monta os headers como Record<string,string> explícito pra evitar o erro de
  // tipo do TypeScript com { Authorization?: undefined } (spread condicional
  // gera uma union incompatível com HeadersInit quando a chave está ausente).
  const baseHeaders: Record<string, string> = {
    "User-Agent": BSKY_USER_AGENT,
    Accept: "application/json",
  };
  if (token) baseHeaders["Authorization"] = `Bearer ${token}`;

  const mapOpts: MapBskyPostsOptions = { nowMs, windowHours, minEngagement };

  const all: RadarCandidate[] = [];
  let failures = 0;

  for (const rawQuery of queries) {
    const q = rawQuery.trim();
    if (!q) continue;

    try {
      const url =
        `${base}/xrpc/app.bsky.feed.searchPosts` +
        `?q=${encodeURIComponent(q)}` +
        `&sort=top` +
        `&since=${encodeURIComponent(sinceIso)}` +
        `&limit=${limit}`;

      const res = await fetch(url, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(20_000),
      });

      if (!res.ok) {
        failures++;
        console.warn(
          `[bluesky-discovery] query "${q}" respondeu ${res.status} — pulando`
        );
        continue;
      }

      const json = await res.json();
      const candidates = mapBskyPosts(json, { ...mapOpts, query: q });
      all.push(...candidates);
    } catch (err) {
      failures++;
      console.warn(
        `[bluesky-discovery] query "${q}" falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }

  if (queries.length > 0 && failures >= queries.length) {
    console.warn(
      "[bluesky-discovery] TODAS as queries falharam — Bluesky API " +
        "possivelmente indisponível ou geo-bloqueada (M-195). " +
        "Fonte Bluesky zerada neste run; as outras fontes seguem."
    );
  }

  return all;
}
