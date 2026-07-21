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
// M-111b — queries ANCORADAS EM FERRAMENTA: "AI video viral" pescava spam
// global de hashtag (queixa do fundador). Cada query nomeia um gerador — é
// onde vivem as showcases cinematográficas do nicho.
export const DEFAULT_YT_QUERIES = [
  "Higgsfield AI showcase",
  "Sora 2 cinematic",
  "Kling AI cinematic",
  "Veo 3 showcase",
  "AI generated short film",
];

/** Queries do modo SURGING (M-119b; env VIRAL_YT_QUERIES_SURGING sobrepõe, CSV).
 * CURTAS de propósito: a matriz de teste real (2026-07-10) mostrou que as
 * queries longas/ancoradas retornam ZERO numa janela de 48h com order=date —
 * o pool recente só aparece com o nome cru da ferramenta. O lixo que a query
 * curta pesca junto morre nas camadas seguintes (heurísticas de idioma/
 * hashtag, piso de 10k views em 48h e juiz Gemini fail-closed). */
export const DEFAULT_YT_QUERIES_SURGING = [
  "Sora 2",
  "Kling AI",
  "Veo 3",
  "Higgsfield",
  "AI short film",
];

// ============================================================
// M-146 — ROTAÇÃO DIÁRIA DE QUERIES: com 5 queries FIXAS, o top da semana
// (order=viewCount) é estável e o dedup esgota o pool em 1-2 dias — o radar
// achava 8-17/dia com deduped=0 SEMPRE (série real 10-14/07). Um pool maior
// rotacionado por dia devolve sangue novo sem mexer na calibração por modo.
// Env VIRAL_YT_QUERIES/SURGING sobrepõe (aí a rotação não se aplica).
// ============================================================

/** Pool PROVEN (campeões da semana, queries ancoradas em ferramenta). */
export const QUERY_POOL_PROVEN = [
  "Higgsfield AI showcase",
  "Sora 2 cinematic",
  "Kling AI cinematic",
  "Veo 3 showcase",
  "AI generated short film",
  "Runway Gen-4 film",
  "AI commercial ad",
  "AI music video",
  "Luma Dream Machine video",
  "Pika labs video",
  "AI movie trailer",
  "Midjourney video showcase",
  "AI VFX breakdown",
  "Grok Imagine video",
  "Hailuo AI video",
  // M-153 — pool ampliado (mais diversidade por ciclo da rotação).
  "AI animation short",
  "Seedance AI video",
  "AI influencer video",
  "text to video demo",
  "AI film festival",
  // M-159b — ÍMÃ DE AUDIÊNCIA (comparações de época/nostalgia feitas por IA).
  // Validados EMPIRICAMENTE por sondagem yt-dlp (18/07/2026): hits curtos
  // ≥500k views ("Then (1984) vs Now (2026)" 787k/110s; "How we treated AI
  // in 2023 vs 2026" 4,7M/131s). 13 variantes testadas foram REJEITADAS com
  // evidência ("generations/decades/evolution" caem em explainer técnico e
  // documentário) — não recolocar termo daquela família sem sondar de novo.
  "then vs now AI",
  "AI then and now celebrities",
];

/** Pool SURGING (nomes crus — janela de 48h só responde a query curta). */
export const QUERY_POOL_SURGING = [
  "Sora 2",
  "Kling AI",
  "Veo 3",
  "Higgsfield",
  "AI short film",
  "Runway Gen-4",
  "Pika 2",
  "Luma AI",
  "Grok Imagine",
  "Hailuo AI",
  "AI trailer",
  "AI ad",
  // M-153 — pool ampliado.
  "Seedance",
  "AI animation",
  "Midjourney video",
  "AI film",
  // M-159b — ímã de audiência em variante CURTA (a janela de 48h responde
  // melhor a 1-3 palavras): encurtadas dos termos sondados + "AI reimagined"
  // extraído do padrão dos títulos vencedores da sondagem. Risco anotado:
  // "AI time travel"/"historical events AI" tangenciam guerra/tragédia — o
  // juiz segura (fronteira M-97/M-159b); não afrouxar o prompt por eles.
  "AI time travel",
  "historical events AI",
  "AI reimagined",
];

/**
 * Janela DESLIZANTE do pool: pega `count` queries começando em
 * (dayIndex*count) % len, com wrap-around — cada dia cobre um trecho
 * diferente e o ciclo percorre o pool inteiro. PURA (testável).
 */
export function rotateQueries(
  pool: readonly string[],
  count: number,
  dayIndex: number
): string[] {
  if (pool.length === 0 || count <= 0) return [];
  const n = Math.min(count, pool.length);
  const start = (((dayIndex * n) % pool.length) + pool.length) % pool.length;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(pool[(start + i) % pool.length]);
  }
  return out;
}

/** Índice do dia (dias desde a época, UTC) — semente da rotação diária. */
export function utcDayIndex(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 86_400_000);
}

/**
 * M-156b — semente por JANELA DE 6H (4 janelas/dia): a semente por DIA fazia
 * o "Vasculhar agora" repetir as MESMAS queries da varredura da manhã (caso
 * real 18/07: manual às 17h achou 2, inseriu 0 — tudo já visto). Com a
 * janela de 6h, cada disparo em horário diferente varre um trecho NOVO do
 * pool; o cron diário (07:00 UTC) continua determinístico dentro da janela.
 */
export function rotationWindowIndex(now: Date = new Date()): number {
  return Math.floor(now.getTime() / (6 * 3_600_000));
}

/** Um candidato descoberto — espelha o subconjunto do contrato viral_candidates
 * que o fetcher preenche. userId/status/discoveredAt são carimbados no cron.
 * M-168 — 'x'/'x-text' entram pela watchlist do X (mesmos valores do fluxo
 * manual M-123/M-151, então o resto do pipeline já sabe montar). */
export interface RadarCandidate {
  sourcePlatform: "reddit" | "youtube" | "x" | "x-text";
  sourceUrl: string;
  videoUrl: string | null;
  audioUrl: string | null;
  title: string | null;
  author: string | null;
  score: number;
  thumbnailUrl: string | null;
  /** M-168 — veio de DESCOBERTA ABERTA (watchlist/busca, não curadoria
   * humana)? Decide o default do juiz caído (fail-closed). NÃO persiste —
   * só vive no lote em memória da varredura. */
  openDiscovery?: boolean;
}

/**
 * M-111c/M-168 — default de relevância quando o juiz NÃO respondeu (caído ou
 * item sem veredito no lote): descoberta ABERTA (busca YouTube, watchlist do
 * X) = fail-closed (rejeita — sem juiz, busca aberta enchia o painel de lixo
 * e conta oficial posta muito não-postável); Reddit/manual = fail-open
 * (pré-curados por upvotes/pelo fundador — o humano segue como gate final).
 * PURA — usada no catch do cron E no default por índice do radar-phrase,
 * pra as duas pontas nunca divergirem em silêncio.
 */
export function judgeDownDefaultRelevant(c: {
  sourcePlatform: string;
  openDiscovery?: boolean;
}): boolean {
  return !(c.sourcePlatform === "youtube" || c.openDiscovery === true);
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

// ============================================================
// M-111b — QUALIDADE DO RADAR (queixa do fundador: spam irrelevante em outras
// línguas). Três camadas: (1) heurísticas puras abaixo; (2) views REAIS via
// videos.list como piso de viralização; (3) juiz de relevância Gemini no cron.
// ============================================================

/** Proporção de caracteres fora do latim/comum. Título em devanágari/árabe/
 *  bengali etc. não serve pro público pt-BR (o texto na tela é ilegível). PURA. */
export function nonLatinRatio(text: string): number {
  const chars = [...(text || "")].filter((c) => /\S/.test(c));
  if (chars.length === 0) return 0;
  // Comparação por code point (sem classes unicode frágeis): latim básico e
  // estendido, pontuação geral, moeda e emojis NÃO contam como "outra língua".
  const nonLatin = chars.filter((c) => {
    const cp = c.codePointAt(0) ?? 0;
    if (cp <= 0x024f) return false; // ASCII + latim-1 + latim estendido A/B
    if (cp >= 0x1e00 && cp <= 0x1eff) return false; // latim estendido adicional
    if (cp >= 0x2000 && cp <= 0x206f) return false; // pontuação geral
    if (cp >= 0x20a0 && cp <= 0x20cf) return false; // símbolos de moeda
    if (cp >= 0x1f000) return false; // emoji
    return true;
  }).length;
  return nonLatin / chars.length;
}

/** Densidade de hashtags no título (spam-farm usa 6+). PURA. */
export function hashtagCount(text: string): number {
  return ((text || "").match(/#/g) ?? []).length;
}

/** Filtro heurístico barato PRÉ-juiz: derruba o spam óbvio sem gastar IA. PURA. */
export function passesHeuristicQuality(c: RadarCandidate): boolean {
  const title = c.title ?? "";
  if (!title.trim()) return false;
  if (nonLatinRatio(title) > 0.2) return false; // ilegível pro público
  if (hashtagCount(title) > 4) return false; // spam-farm de hashtag
  return true;
}

/**
 * Busca as VIEWS reais dos vídeos (videos.list, 1 chamada por lote de até 50 ids)
 * e devolve Map id→views. A search API não retorna estatísticas — sem isto o
 * "viral" era só palavra na query. Falha graciosa → Map vazio (piso não aplica).
 */
export async function fetchYouTubeViewCounts(
  videoIds: string[],
  accessToken: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (videoIds.length === 0 || !accessToken) return out;
  try {
    const url =
      "https://www.googleapis.com/youtube/v3/videos?part=statistics" +
      `&id=${encodeURIComponent(videoIds.slice(0, 50).join(","))}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as {
      items?: Array<{ id?: string; statistics?: { viewCount?: string } }>;
      error?: { code?: number; message?: string };
    };
    if (!res.ok || json.error) return out;
    for (const it of json.items ?? []) {
      if (it.id) out.set(it.id, Number(it.statistics?.viewCount ?? 0));
    }
  } catch {
    // graceful — sem views, o piso simplesmente não corta
  }
  return out;
}

/** Extrai o videoId de uma sourceUrl watch?v=. PURA. */
export function youtubeIdFromUrl(url: string): string | null {
  const m = /[?&]v=([\w-]{6,})/.exec(url || "");
  return m ? m[1] : null;
}

/** publishedAfter (RFC3339) = agora - N dias. PURA. */
export function publishedAfterISO(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** M-119b — modos de busca do radar: "proven" = campeões da semana (viewCount/
 * 7d — topo ESTÁVEL: devolve os mesmos vídeos dia após dia, e o descartado
 * nunca volta, então o radar secava); "surging" = enviados nas últimas 48h
 * ordenados por data — combinado com o piso de views (videos.list depois),
 * sobra só vídeo NOVO que já explodiu = viralizando AGORA. As duas buscas
 * rodam por query em toda varredura; o dedup mata a sobreposição. */
export type YtSearchMode = "proven" | "surging";

/**
 * Busca showcases virais no YouTube pra UMA query. GRÁTIS via YouTube Data API
 * com o Bearer do token EXISTENTE do canal (reusa o refresh do youtube-client no
 * cron — aqui recebemos o access token já pronto). Curtos, no modo escolhido
 * (M-119b). Falha (rede/quota/403) é ISOLADA: loga e devolve [].
 */
export async function fetchYouTubeViralShowcases(
  query: string,
  accessToken: string,
  mode: YtSearchMode = "proven"
): Promise<RadarCandidate[]> {
  const q = query.trim();
  if (!q || !accessToken) return [];
  try {
    // M-111b — order=viewCount + query genérica pescava SPAM global de hashtag
    // (shorts em urdu/indonésio de #viral, queixa do fundador). relevanceLanguage
    // + regionCode puxam o pool anglófono onde vivem as showcases de IA; a
    // relevância REAL é garantida depois (heurísticas + juiz Gemini + piso de views).
    // M-119b (2ª calibração, provada em teste local): surging = MAIS VISTOS
    // dentro de 48h — order=date trazia uploads de minutos de vida com ~0 views
    // e o piso matava 100% (3 varreduras reais: inserted=0). viewCount + janela
    // DESLIZANTE de 48h rotaciona o topo diariamente (o que o proven/7d não faz).
    const modeParams =
      mode === "surging"
        ? `&order=viewCount&publishedAfter=${encodeURIComponent(publishedAfterISO(2))}`
        : `&order=viewCount&publishedAfter=${encodeURIComponent(publishedAfterISO(7))}`;
    const url =
      "https://www.googleapis.com/youtube/v3/search" +
      "?part=snippet&type=video&videoDuration=short" +
      "&relevanceLanguage=en&regionCode=US" +
      modeParams +
      // M-153 — 10→15 por query ("o radar só puxa 3 vídeos" — o funil
      // dedup+heurística+juiz+piso estreita muito; mais entrada = mais saída).
      `&q=${encodeURIComponent(q)}&maxResults=15`;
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
