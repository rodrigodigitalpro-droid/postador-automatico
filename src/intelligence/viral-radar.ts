/**
 * viral-radar — O RADAR (M-111): descoberta de vídeos virais de IA prontos pra
 * RECONTEXTUALIZAR num tweet-reel.
 *
 * Este módulo tem os FETCHERS (Reddit JSON + YouTube Data — ambos DE GRAÇA) e as
 * funções PURAS de parse/mapeamento (testáveis com fixtures). Nada aqui publica:
 * o radar só DESCOBRE candidatos; virar reel exige ação humana no painel
 * (segurança editorial — conteúdo de terceiros nunca é auto-publicado).
 *
 * Robustez (regra da casa): fonte fora do ar → loga e devolve lista vazia
 * (NUNCA crash). Um item malformado é pulado sem derrubar o lote.
 *
 * Créditos: a fonte (source_url/author) é preservada em cada candidato pra ser
 * creditada na legenda quando identificável.
 */

/** User-Agent próprio — o Reddit bloqueia UAs genéricos/vazios com 429. */
const REDDIT_USER_AGENT = "PostadorAutomatico/1.0";

/** Duração máxima do clipe de origem (s). Reels de recontexto são curtos. */
export const MAX_CLIP_SECONDS = 90;

/** Subreddits default do radar (env VIRAL_SUBREDDITS sobrepõe, CSV). */
export const DEFAULT_SUBREDDITS = [
  "aivideo",
  "ChatGPT",
  "singularity",
  "OpenAI",
  "artificial",
];

/** Queries default do YouTube (env VIRAL_YT_QUERIES sobrepõe, CSV). */
export const DEFAULT_YT_QUERIES = [
  "Higgsfield showcase",
  "Sora 2 showcase",
  "AI video viral",
];

/** Um candidato descoberto — espelha o subconjunto do contrato viral_candidates
 * que o fetcher preenche. userId/status/discoveredAt são carimbados no cron. */
export interface RadarCandidate {
  sourcePlatform: "reddit" | "youtube";
  sourceUrl: string;
  videoUrl: string | null;
  audioUrl: string | null;
  title: string | null;
  author: string | null;
  score: number;
  thumbnailUrl: string | null;
}

// ============================================================
// REDDIT — GET /r/<sub>/top.json?t=day (JSON público, sem chave).
// ============================================================

/** Desescapa entidades HTML que o Reddit injeta nas URLs (&amp; -> &, etc.). */
export function unescapeRedditUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  return s || null;
}

/**
 * Deriva a URL da trilha DASH de ÁUDIO a partir do fallback_url do vídeo.
 *
 * FRAGILIDADE (documentada de propósito): o `fallback_url` do Reddit é o MP4 do
 * VÍDEO SEM ÁUDIO — o áudio vive num arquivo DASH separado no MESMO diretório.
 * O padrão histórico é trocar o segmento de resolução (ex.: `DASH_720.mp4`,
 * `DASH_480`) por `DASH_AUDIO_128.mp4`. Isso NÃO é contrato oficial do Reddit e
 * pode mudar/quebrar; alguns vídeos (GIFs sem som) não têm áudio nenhum. Por
 * isso: só derivamos quando `has_audio` é verdadeiro (ou desconhecido), e o
 * consumidor deve tolerar 404 na hora do download (candidato vira 'failed', sem
 * crash). Retorna null quando não dá pra derivar com segurança.
 */
export function deriveRedditAudioUrl(
  fallbackUrl: string | null | undefined,
  hasAudio: boolean | undefined
): string | null {
  const clean = unescapeRedditUrl(fallbackUrl);
  if (!clean) return null;
  // has_audio === false é o único sinal CONFIÁVEL de que não há trilha.
  if (hasAudio === false) return null;

  // Separa a query (?source=fallback&...) do path do arquivo.
  const [path, query] = clean.split("?", 2);
  // Casa o segmento de resolução no fim do path: /DASH_720.mp4 ou /DASH_720
  const m = path.match(/\/DASH_\d+(?:\.mp4)?$/i);
  if (!m) return null;
  const audioPath = path.slice(0, m.index) + "/DASH_AUDIO_128.mp4";
  return query ? `${audioPath}?${query}` : audioPath;
}

/** Shape mínimo de um child do listing do Reddit (só o que usamos). */
interface RedditListing {
  data?: {
    children?: Array<{
      data?: {
        is_video?: boolean;
        score?: number;
        title?: string;
        author?: string;
        permalink?: string;
        thumbnail?: string;
        media?: {
          reddit_video?: {
            fallback_url?: string;
            duration?: number;
            has_audio?: boolean;
          };
        };
      };
    }>;
  };
}

/**
 * Mapeia UM listing do Reddit em candidatos. PURA e testável (recebe o JSON já
 * parseado). Filtra: é vídeo nativo do Reddit, score >= minScore, duração <=
 * MAX_CLIP_SECONDS. Extrai fallback_url (mp4 sem áudio), deriva a trilha DASH,
 * desescapa a thumbnail, monta o permalink absoluto como source_url.
 */
export function parseRedditListing(
  json: unknown,
  minScore: number
): RadarCandidate[] {
  const listing = json as RedditListing;
  const children = listing?.data?.children;
  if (!Array.isArray(children)) return [];

  const out: RadarCandidate[] = [];
  for (const child of children) {
    const d = child?.data;
    if (!d || d.is_video !== true) continue;

    const rv = d.media?.reddit_video;
    if (!rv || !rv.fallback_url) continue;

    const score = typeof d.score === "number" ? d.score : 0;
    if (score < minScore) continue;

    const duration = typeof rv.duration === "number" ? rv.duration : null;
    if (duration !== null && duration > MAX_CLIP_SECONDS) continue;

    const videoUrl = unescapeRedditUrl(rv.fallback_url);
    if (!videoUrl) continue;

    const permalink = d.permalink ? `https://www.reddit.com${d.permalink}` : null;
    if (!permalink) continue; // sem source_url não há como creditar/dedup

    // thumbnail: o Reddit devolve 'self'/'default'/'nsfw' pra posts sem imagem.
    const thumb = unescapeRedditUrl(d.thumbnail);
    const thumbnailUrl =
      thumb && /^https?:\/\//i.test(thumb) ? thumb : null;

    out.push({
      sourcePlatform: "reddit",
      sourceUrl: permalink,
      videoUrl,
      audioUrl: deriveRedditAudioUrl(rv.fallback_url, rv.has_audio),
      title: d.title?.trim() || null,
      author: d.author ? `u/${d.author}` : null,
      score,
      thumbnailUrl,
    });
  }
  return out;
}

/**
 * Busca vídeos virais nos subreddits dados (top do dia). GRÁTIS (JSON público),
 * com User-Agent próprio (o Reddit bloqueia UA vazio). Uma fonte fora do ar é
 * ISOLADA: loga e segue — nunca derruba o radar. Retorna a lista agregada.
 */
/**
 * M-111 (fix pós-1ª varredura) — o Reddit BLOQUEOU o .json público (403 até
 * com UA de navegador, confirmado em 2026-07-06). O caminho oficial é a API
 * OAuth com client_credentials (grátis, 100 req/min): app criado em
 * reddit.com/prefs/apps → REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET no env.
 * Sem as envs → tenta o caminho público (pode voltar a funcionar) e falha
 * gracioso. Token cacheado no módulo (dura ~1h; margem de 5min).
 */
let redditTokenCache: { token: string; expiresAt: number } | null = null;

async function redditAccessToken(): Promise<string | null> {
  const id = process.env.REDDIT_CLIENT_ID;
  const secret = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (redditTokenCache && Date.now() < redditTokenCache.expiresAt) {
    return redditTokenCache.token;
  }
  try {
    const res = await fetch("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        Authorization:
          "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": REDDIT_USER_AGENT,
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[viral-radar] reddit oauth respondeu ${res.status}`);
      return null;
    }
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return null;
    redditTokenCache = {
      token: json.access_token,
      expiresAt: Date.now() + ((json.expires_in ?? 3600) - 300) * 1000,
    };
    return json.access_token;
  } catch (err) {
    console.warn(
      `[viral-radar] reddit oauth falhou (${
        err instanceof Error ? err.message : String(err)
      })`
    );
    return null;
  }
}

export async function fetchRedditViralVideos(
  subreddits: string[],
  minScore: number
): Promise<RadarCandidate[]> {
  const all: RadarCandidate[] = [];
  // Com OAuth vai pra oauth.reddit.com (caminho suportado); sem envs, tenta o
  // público como última cartada.
  const token = await redditAccessToken();
  const base = token ? "https://oauth.reddit.com" : "https://www.reddit.com";
  for (const sub of subreddits) {
    const clean = sub.trim().replace(/^r\//i, "");
    if (!clean) continue;
    try {
      const res = await fetch(
        `${base}/r/${encodeURIComponent(clean)}/top${token ? "" : ".json"}?t=day&limit=25&raw_json=1`,
        {
          headers: {
            "User-Agent": REDDIT_USER_AGENT,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (!res.ok) {
        console.warn(
          `[viral-radar] reddit r/${clean} respondeu ${res.status} — pulando`
        );
        continue;
      }
      const json = await res.json();
      all.push(...parseRedditListing(json, minScore));
    } catch (err) {
      // Fonte fora do ar / timeout / JSON quebrado: loga e segue (graceful).
      console.warn(
        `[viral-radar] reddit r/${clean} falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }
  return all;
}

// ============================================================
// YOUTUBE — GET /youtube/v3/search (Bearer do token EXISTENTE do canal).
// O download do YouTube fica pro futuro: video_url = null, o card linka a fonte.
// ============================================================

/** Shape mínimo da resposta do search do YouTube (só o que usamos). */
interface YouTubeSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }>;
  error?: { code?: number; message?: string };
}

/**
 * Mapeia a resposta do search do YouTube em candidatos. PURA e testável.
 * source_url = watch?v=<id>; video_url = null (download é futuro — o card do
 * painel linka a fonte). Pega a melhor thumbnail disponível. Sem score de views
 * aqui (a busca ordena por viewCount mas não devolve o número no search básico;
 * fica 0 — o sinal é o ranking). Itens sem videoId são pulados.
 */
export function mapYouTubeSearch(json: unknown): RadarCandidate[] {
  const resp = json as YouTubeSearchResponse;
  const items = resp?.items;
  if (!Array.isArray(items)) return [];

  const out: RadarCandidate[] = [];
  for (const it of items) {
    const videoId = it?.id?.videoId;
    if (!videoId) continue;
    const sn = it.snippet ?? {};
    const thumb =
      sn.thumbnails?.high?.url ??
      sn.thumbnails?.medium?.url ??
      sn.thumbnails?.default?.url ??
      null;
    out.push({
      sourcePlatform: "youtube",
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      // Download do YouTube fica pro futuro (fora do escopo v1).
      videoUrl: null,
      audioUrl: null,
      title: sn.title?.trim() || null,
      author: sn.channelTitle?.trim() || null,
      score: 0,
      thumbnailUrl: thumb,
    });
  }
  return out;
}

/** publishedAfter (RFC3339) = agora - N dias. PURA. */
export function publishedAfterISO(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Busca showcases virais no YouTube pra UMA query. GRÁTIS via YouTube Data API
 * com o Bearer do token EXISTENTE do canal (reusa o refresh do youtube-client no
 * cron — aqui recebemos o access token já pronto). Ordena por viewCount, curtos,
 * últimos 7 dias. Falha (rede/quota/403) é ISOLADA: loga e devolve [].
 */
export async function fetchYouTubeViralShowcases(
  query: string,
  accessToken: string
): Promise<RadarCandidate[]> {
  const q = query.trim();
  if (!q || !accessToken) return [];
  try {
    const url =
      "https://www.googleapis.com/youtube/v3/search" +
      "?part=snippet&type=video&videoDuration=short&order=viewCount" +
      `&publishedAfter=${encodeURIComponent(publishedAfterISO(7))}` +
      `&q=${encodeURIComponent(q)}&maxResults=10`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as YouTubeSearchResponse;
    if (!res.ok || json.error) {
      console.warn(
        `[viral-radar] youtube search "${q}" respondeu ${
          json.error?.code ?? res.status
        }: ${json.error?.message ?? "erro"} — pulando`
      );
      return [];
    }
    return mapYouTubeSearch(json);
  } catch (err) {
    console.warn(
      `[viral-radar] youtube search "${q}" falhou (${
        err instanceof Error ? err.message : String(err)
      }) — pulando`
    );
    return [];
  }
}

// ============================================================
// HELPERS PUROS DE ORQUESTRAÇÃO (dedup, cap, config) — testáveis sem rede/DB.
// ============================================================

/** Lê uma lista CSV de env com fallback pra default (vazio -> default). */
export function parseCsvEnv(
  raw: string | undefined,
  fallback: string[]
): string[] {
  if (!raw) return fallback;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : fallback;
}

/**
 * Remove candidatos cujo source_url já existe (dedup por URL). PURA: recebe o
 * conjunto de URLs conhecidas e também deduplica DENTRO do lote (dois subreddits
 * podem devolver o mesmo cross-post). Preserva a ordem de descoberta.
 */
export function dedupeCandidates(
  candidates: RadarCandidate[],
  knownUrls: Set<string>
): RadarCandidate[] {
  const seen = new Set(knownUrls);
  const out: RadarCandidate[] = [];
  for (const c of candidates) {
    if (!c.sourceUrl || seen.has(c.sourceUrl)) continue;
    seen.add(c.sourceUrl);
    out.push(c);
  }
  return out;
}

/** Cap de candidatos 'new' vivos por usuário (mais antigos além do cap saem). */
export const NEW_CANDIDATES_CAP = 30;

/** fail_reason usado quando um candidato 'new' passa do cap por idade. */
export const EXPIRED_FAIL_REASON = "expirado";

/**
 * Dado os IDs dos candidatos 'new' vivos ORDENADOS do mais novo pro mais antigo,
 * devolve os IDs que ESTOURAM o cap (excedentes = os mais antigos), pra virarem
 * 'dismissed' com fail_reason 'expirado'. PURA. Ex.: 35 vivos, cap 30 -> os 5
 * mais antigos são retornados.
 */
export function overCapIds(
  newestFirstIds: string[],
  cap: number = NEW_CANDIDATES_CAP
): string[] {
  if (newestFirstIds.length <= cap) return [];
  return newestFirstIds.slice(cap);
}
