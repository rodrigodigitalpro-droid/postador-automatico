// src/intelligence/x-watchlist.ts
//
// M-168 — WATCHLIST DO X: a fonte que replica o fluxo manual COMPROVADO.
//
// CONTEXTO: o Reddit NEGOU a aplicação de API de dados (request 18088301,
// 2026-07-21 — "not in compliance with Responsible Builder Policy") e a fonte
// Reddit está morta sem OAuth. Em paralelo, a evidência de 14 dias (M-167)
// mostrou que os posts que RENDEM são os que o fundador cura no X à mão e
// cola no radar. Esta watchlist automatiza exatamente esse gesto: vigia
// contas de IA de alto sinal via a timeline pública do fxtwitter (mesma
// infra do resolvedor manual M-123/M-151 — sem chave, sem login) e entrega
// os posts que estouraram como candidatos 'x' (vídeo → tweet-reel) e
// 'x-text' (texto → tweet-print), no MESMO shape do candidato colado à mão.
//
// FRAGILIDADE ASSUMIDA (documentada de propósito): o fxtwitter é um proxy
// não-oficial da API interna do X — historicamente quebra quando o X
// rotaciona internals (semanas). Por isso: falha POR CONTA é isolada; todas
// as contas falhando no mesmo run gera um log DESTACADO (o card nunca mente
// — diagnóstico honesto, não silêncio) e a varredura segue com as outras
// fontes. Nunca crash.
//
// SEGURANÇA EDITORIAL: descoberta aberta ⇒ openDiscovery=true — sem juiz
// Gemini vivo, o candidato NÃO entra (fail-closed, doutrina M-111c), porque
// conta oficial posta muita coisa não-postável (vagas, papers, threads
// corporativos) e o piloto automático consome candidatos 'new' sozinho.
//
// Fase 14 (1a) — LEITURA RICA E RÉGUA PRÓPRIA DE VÍDEO. O vídeo é a
// matéria-prima do tweet-reel, e a régua única de 50 mil views / 1 mil
// curtidas deixava passar 1 vídeo a cada 48 h (medido em 01/12/2026 nas 18
// contas). O post COM vídeo ganhou piso próprio (VIRAL_X_VIDEO_*), sai quando
// não serve para reel (GIF, curto demais, marcado como sensível) e grava a
// melhor variante de até 1080p — a principal chega a 4K e encosta no teto de
// download de 200 MB. Todo candidato leva os `sinais` da leitura (idade real,
// velocidade, razão do autor, pré-nota — contas em radar-prescore.ts).
// Quem chama com piso PRÓPRIO (pauta de comentários) lê como antes.
import type { RadarCandidate } from "./viral-radar.js";
import { envInt } from "../config/env.js";
import { calcularSinais, idadeEmHoras, projecao } from "./radar-prescore.js";

/** User-Agent próprio (mesma régua do resolvedor manual do web). */
const FX_USER_AGENT = "PostadorAutomatico/1.0 (radar de virais)";

/** Só mídia servida pelo CDN oficial do X (allowlist anti-SSRF — espelha
 * TWIMG_RE do web/lib/x-video.ts e o SAFE_MEDIA_HOSTS do motor). */
const TWIMG_RE = /(^|\.)twimg\.com$/i;

/**
 * Contas default da watchlist (env VIRAL_X_WATCHLIST sobrepõe, CSV).
 * Curadoria: labs (anúncio oficial = notícia quente) + curadores/criadores
 * cujo feed é o MESMO tipo de post que o fundador cola manualmente
 * (demos virais de ferramenta, vazamento de feature, roundup de news).
 */
export const DEFAULT_X_WATCHLIST = [
  "OpenAI",
  "AnthropicAI",
  "GoogleDeepMind",
  "xai",
  "MistralAI",
  "testingcatalog",
  "rowancheung",
  "minchoi",
  "kimmonismus",
  "TheRundownAI",
  "mreflow",
  "heyBarsee",
  "altryne",
  "AngryTomtweets",
  // M-243 — contas adicionadas por OFERTA MEDIDA (25/11/2026, timeline pública
  // do fxtwitter, pisos do radar, regra do X_TRENDS_ONLY): vídeos de IA acima do
  // piso por dia — GeminiApp 1,36 · perplexity_ai 0,39 · claudeai 0,20 ·
  // Deevid_AI 0,10. Escolhidas por VOLUME de material, não por "qualidade do
  // autor": a mesma medição mostrou que o autor não prevê o alcance do nosso
  // post (Kruskal-Wallis p=0,48; fora da amostra −0,77). O gargalo do slot de
  // reel é oferta (~1,2 vídeo novo/dia em novembro).
  "GeminiApp",
  "perplexity_ai",
  "claudeai",
  "Deevid_AI",
];

/** Janela de frescor: post mais velho que isso não é "estourando agora". */
export const X_WATCHLIST_WINDOW_HOURS = 48;

/** Teto de duração do vídeo (s) — alinhado ao teto de download do M-164. */
export const X_WATCHLIST_MAX_VIDEO_SECONDS = 300;

/** Texto mínimo pra um post SEM vídeo sustentar um tweet-print. */
export const X_TEXT_MIN_CHARS = 50;

/**
 * Fase 14 (1a) — RÉGUA DO POST COM VÍDEO (defaults; as envs VIRAL_X_VIDEO_*
 * sobrepõem). MEDIDO em 01/12/2026 (18 contas, vídeos originais de 5 a 300 s,
 * janela de 48 h): com o piso de 50 mil views / 1 mil curtidas sobrava 1
 * vídeo; com 10 mil / 200, 17; com 5 mil / 100, 23. O piso antigo era o
 * gargalo do slot de reel — o juiz e a escolha (itens 1d/1e) é que separam o
 * bom do mediano, não um corte cego na porta.
 *
 * O PISO BAIXO CONTA COM O RESTO DA ETAPA 1 (revisão do 1a). Sozinho ele tem
 * dois efeitos: (a) o score gravado é o da PRIMEIRA leitura — o dedup por URL
 * não relê o post —, então um vídeo achado cedo com 30 mil views fica com 30
 * mil mesmo chegando a milhões, e na ordem antiga (computeRelevanceScore, que
 * é também o caminho de rollback do 1e) perde para candidato mediano; (b) o
 * reprovado pelo juiz não é gravado e volta a cada varredura enquanto estiver
 * na janela, disputando o teto de novos por run. Quem resolve é o 1d (ordena
 * pela pré-nota e grava o reprovado) e o 1c/1e (sinais e ordem nova). Sem
 * eles no ar — ou em rollback da ordem nova — suba junto
 * VIRAL_X_VIDEO_MIN_VIEWS e VIRAL_X_VIDEO_MIN_LIKES (50000 / 1000 = antes).
 */
export const X_VIDEO_MIN_VIEWS_DEFAULT = 5_000;
export const X_VIDEO_MIN_LIKES_DEFAULT = 100;
/** Vídeo mais curto que isso não sustenta um reel (e GIF chega com duração 0). */
export const X_VIDEO_MIN_SECONDS_DEFAULT = 6;
/** O "p" de 1080p: lado MENOR da maior variante que vai para video_url. */
export const X_VIDEO_MAX_HEIGHT_DEFAULT = 1080;

/**
 * Variante de um vídeo em media.videos[].formats — formato REAL do fxtwitter
 * (medido em 01/12/2026). A resolução NÃO vem em campo: só no caminho da URL
 * (…/vid/avc1/1280x720/nome.mp4). O m3u8 (streaming) vem sem bitrate.
 */
export interface FxVideoFormat {
  url?: string;
  /** Bits por segundo NOMINAIS (teto do encoder; o arquivo real fica abaixo). */
  bitrate?: number;
  /** "mp4" | "m3u8". */
  container?: string;
  codec?: string;
}

/**
 * Vídeo de um post. `url` é a MAIOR variante (chega a 3840x2160); GIF vem com
 * `type: "gif"`, `duration: 0` e URL sem resolução (…/tweet_video/nome.mp4).
 */
export interface FxVideo {
  url?: string;
  thumbnail_url?: string;
  duration?: number;
  width?: number;
  height?: number;
  /** "video" | "gif". */
  type?: string;
  formats?: FxVideoFormat[];
}

/**
 * Shape de um post do fxtwitter (o que usamos e o que a leitura mede). Vale
 * para a timeline (/2/profile/{handle}/statuses e /media) e para o post por
 * id. As duas gerações da API diferem em dois pontos, e ambos são aceitos:
 *   • reposts: `reposts` na /2, `retweets` na antiga (/status/{id}, a que a
 *     ponte Agent-Reach usa);
 *   • replying_to: objeto na /2, @handle em texto na antiga.
 */
interface FxTimelineTweet {
  id?: string;
  url?: string;
  text?: string;
  created_timestamp?: number;
  views?: number | null;
  likes?: number;
  reposts?: number;
  retweets?: number;
  replies?: number;
  quotes?: number;
  bookmarks?: number;
  lang?: string;
  possibly_sensitive?: boolean;
  replying_to?: string | { screen_name?: string; status?: string } | null;
  /** Presente quando a conta lida REPOSTOU o post de outro autor. */
  reposted_by?: { screen_name?: string; name?: string } | null;
  author?: { screen_name?: string; name?: string; followers?: number };
  media?: {
    videos?: FxVideo[];
    photos?: Array<{ url?: string }>;
  };
  quote?: FxTimelineTweet;
}

interface FxTimelineResponse {
  code?: number;
  results?: FxTimelineTweet[];
}

/** Opções do mapeamento — nowMs entra por parâmetro pra função ser PURA. */
export interface MapFxTimelineOptions {
  nowMs: number;
  windowHours?: number;
  minViews?: number;
  minLikes?: number;
  /**
   * Fase 14 (1a) — régua do post COM vídeo. Ausentes, valem as envs
   * VIRAL_X_VIDEO_MIN_VIEWS / _MIN_LIKES / _MIN_SECONDS / _MAX_HEIGHT — MENOS
   * quando o chamador traz piso próprio (minViews/minLikes): aí o vídeo herda
   * esse piso e nenhuma regra nova se aplica (ver reguaDeVideo).
   * `videoMinSeconds: 0` = sem duração mínima (GIF passa);
   * `videoMaxHeight: 0` = grava a URL principal do fxtwitter, sem escolher.
   */
  videoMinViews?: number;
  videoMinLikes?: number;
  videoMinSeconds?: number;
  videoMaxHeight?: number;
}

/** Régua resolvida do post com vídeo (uma vez por página lida). */
interface ReguaDeVideo {
  minViews: number;
  minLikes: number;
  /** 0 = sem duração mínima e sem descarte de GIF. */
  minSeconds: number;
  /** 0 = sem escolha de variante (URL principal). */
  maxHeight: number;
  /** Post que o X marcou como sensível sai? */
  descartaSensivel: boolean;
}

/**
 * Fase 14 (1a) — decide a régua do post com vídeo. DOIS LEITORES, de propósito:
 *
 *   • RADAR (ninguém passa piso — varredura da watchlist e ponte Agent-Reach):
 *     o vídeo vai virar reel. Vale o piso próprio de vídeo e saem o GIF, o
 *     vídeo curto demais e o post marcado como sensível; video_url recebe a
 *     melhor variante até o teto de altura.
 *   • PISO PRÓPRIO (pauta de comentários, que passa minViews/minLikes): o post
 *     é ALVO DE COMENTÁRIO, não matéria-prima — um GIF ou um vídeo de 3 s
 *     continua sendo um bom post para comentar, e o arquivo nunca é baixado.
 *     O vídeo herda o piso do chamador e NADA mais muda: a leitura é a mesma
 *     de antes da Fase 14.
 *
 * Uma opção `video*` explícita vence nos dois casos (testes e quem quiser a
 * régua de reel junto com piso próprio). O descarte do post sensível não tem
 * opção nem flag: vale sempre na régua do radar e nunca com piso próprio.
 */
function reguaDeVideo(
  opts: MapFxTimelineOptions,
  minViews: number,
  minLikes: number
): ReguaDeVideo {
  const pisoProprio = opts.minViews !== undefined || opts.minLikes !== undefined;
  return {
    minViews:
      opts.videoMinViews ??
      (pisoProprio
        ? minViews
        : envInt("VIRAL_X_VIDEO_MIN_VIEWS", X_VIDEO_MIN_VIEWS_DEFAULT)),
    minLikes:
      opts.videoMinLikes ??
      (pisoProprio
        ? minLikes
        : envInt("VIRAL_X_VIDEO_MIN_LIKES", X_VIDEO_MIN_LIKES_DEFAULT)),
    minSeconds:
      opts.videoMinSeconds ??
      (pisoProprio
        ? 0
        : envInt("VIRAL_X_VIDEO_MIN_SECONDS", X_VIDEO_MIN_SECONDS_DEFAULT)),
    maxHeight:
      opts.videoMaxHeight ??
      (pisoProprio
        ? 0
        : envInt("VIRAL_X_VIDEO_MAX_HEIGHT", X_VIDEO_MAX_HEIGHT_DEFAULT)),
    descartaSensivel: !pisoProprio,
  };
}

/** A URL é do CDN oficial do X? (mesma allowlist anti-SSRF do TWIMG_RE). */
function isTwimgUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return TWIMG_RE.test(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/** Resolução escrita no caminho da variante: …/vid/avc1/1280x720/nome.mp4. */
const VARIANT_RESOLUTION_RE = /\/(\d{2,5})x(\d{2,5})\//;

/**
 * Fase 14 (1a) — PURA. Escolhe a variante MP4 que vai para video_url: a MELHOR
 * cujo lado menor não passa de `maxHeight` (o "p" de 1080p — pelo lado menor
 * para o vídeo em pé 1080x1920 contar como 1080p, não como "1920").
 *
 * POR QUÊ: o `url` principal do fxtwitter é a MAIOR variante. MEDIDO em
 * 01/12/2026 (HEAD no CDN): um vídeo de 160 s em 3840x2160 tem 196 MB — no
 * limite do teto de download de 200 MB do assemble-tweet-reel — e o mesmo
 * vídeo em 1920x1080 tem 63 MB. O canvas do reel tem 1080 px de largura:
 * acima de 1080p só há peso, não imagem. (O bitrate informado é o teto do
 * encoder; os arquivos medidos ficaram entre 22% e 91% dele.)
 *
 * Só concorre variante MP4 do CDN oficial com a resolução legível na URL (o
 * m3u8 e o que vier de outro host ficam de fora). Sem nenhuma variante assim
 * (GIF, resposta antiga sem `formats`) ou com `maxHeight` 0, devolve a URL
 * principal — o comportamento de antes. Se TODAS passam do teto, a menor.
 */
export function pickXVideoVariantUrl(
  video: FxVideo | null | undefined,
  maxHeight: number
): string | null {
  const principal = video?.url && isTwimgUrl(video.url) ? video.url : null;
  if (!video || !(maxHeight > 0)) return principal;

  const variantes: Array<{
    url: string;
    lado: number;
    pixels: number;
    bitrate: number;
  }> = [];
  const vistas = new Set<string>();
  const concorre = (f: FxVideoFormat | null | undefined) => {
    const url = f?.url;
    if (!url || vistas.has(url) || !isTwimgUrl(url)) return;
    const caminho = new URL(url).pathname;
    const mp4 = f.container ? f.container === "mp4" : /\.mp4$/i.test(caminho);
    const res = VARIANT_RESOLUTION_RE.exec(caminho);
    if (!mp4 || !res) return;
    const largura = Number(res[1]);
    const altura = Number(res[2]);
    vistas.add(url);
    variantes.push({
      url,
      lado: Math.min(largura, altura),
      pixels: largura * altura,
      bitrate: Number.isFinite(f.bitrate) ? Number(f.bitrate) : 0,
    });
  };
  for (const f of Array.isArray(video.formats) ? video.formats : []) concorre(f);
  // A principal também concorre: `formats` pode vir incompleto.
  concorre({ url: video.url });
  if (variantes.length === 0) return principal;

  // Melhor primeiro: lado menor, depois área, depois bitrate.
  variantes.sort(
    (a, b) => b.lado - a.lado || b.pixels - a.pixels || b.bitrate - a.bitrate
  );
  const dentroDoTeto = variantes.find((v) => v.lado <= maxHeight);
  return (dentroDoTeto ?? variantes[variantes.length - 1]).url;
}

/** Contador do fxtwitter → número não negativo, ou null quando não veio. */
function contagem(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor >= 0
    ? valor
    : null;
}

/** Chave do autor REAL do post (repost credita o original), sem diferenciar maiúsculas. */
function autorDoPost(t: FxTimelineTweet, handle: string): string {
  return String(t.author?.screen_name ?? handle).toLowerCase();
}

/**
 * Fase 14 (1a) — projeção de views (radar-prescore) de cada post ORIGINAL da
 * página, por autor → por id. É a base da razão do autor: o post é comparado
 * com os OUTROS posts do mesmo autor na mesma leitura. Fica de fora o que não
 * serve de régua: resposta (conversa rende bem menos que post), post sem data
 * e post sem views. O id como chave tira a duplicata do auto-repost (o mesmo
 * post aparece duas vezes na página). A janela de frescor NÃO se aplica aqui:
 * os posts antigos da página são justamente os maduros, a referência.
 */
function projecoesDaPagina(
  results: FxTimelineTweet[],
  handle: string,
  nowMs: number
): Map<string, Map<string, number>> {
  const porAutor = new Map<string, Map<string, number>>();
  for (const t of results) {
    if (!t?.id || t.replying_to) continue;
    const createdMs = (t.created_timestamp ?? 0) * 1000;
    const views = Number.isFinite(t.views) ? Number(t.views) : 0;
    if (!createdMs || views <= 0) continue;
    const autor = autorDoPost(t, handle);
    let doAutor = porAutor.get(autor);
    if (!doAutor) {
      doAutor = new Map<string, number>();
      porAutor.set(autor, doAutor);
    }
    doAutor.set(t.id, projecao(views, idadeEmHoras(createdMs, nowMs)));
  }
  return porAutor;
}

/** Remove o link t.co pendurado no fim do texto (o fxtwitter costuma limpar,
 * mas post com link externo mantém o encurtado — no print ele é ruído). */
export function stripTrailingTco(text: string): string {
  return text.replace(/\s*https:\/\/t\.co\/\w+\s*$/g, "").trim();
}

/**
 * Mapeia UMA timeline do fxtwitter em candidatos do radar. PURA e testável.
 *
 * Filtros (na ordem): tem id; não é reply (replying_to); está na janela de
 * frescor; passa o piso de viralização (views OU likes — OR de propósito:
 * conta menor de curadoria tem menos views absolutas mas likes altos são
 * sinal igual); com vídeo do CDN oficial até o teto → 'x'; sem vídeo e com
 * texto que se sustenta → 'x-text'. Vídeo longo demais ou fora do CDN é
 * DESCARTADO (não degrada pra x-text — o post é sobre o vídeo).
 *
 * Fase 14 (1a) — o vídeo é resolvido ANTES do piso, porque o piso depende
 * dele: post COM vídeo usa a régua de vídeo (reguaDeVideo), post de texto
 * segue em VIRAL_X_MIN_VIEWS / VIRAL_X_MIN_LIKES. Na régua do radar também
 * saem o GIF, o vídeo curto demais e o post marcado como sensível (mesma
 * doutrina: descarta, não degrada pra print), e video_url recebe a melhor
 * variante até o teto de altura. Todo candidato sai com `sinais`.
 *
 * Convenções ESPELHADAS do resolvedor manual (web/lib/x-video.ts): título =
 * texto (+ "[post citado]" no quote, cap 500), author = @screen_name do
 * autor REAL (repost credita o original), score = views.
 */
export function mapFxTimeline(
  json: unknown,
  handle: string,
  opts: MapFxTimelineOptions
): RadarCandidate[] {
  const resp = json as FxTimelineResponse;
  const results = resp?.results;
  if (!Array.isArray(results)) return [];

  const windowMs =
    (opts.windowHours ?? X_WATCHLIST_WINDOW_HOURS) * 3_600_000;
  const minViews = opts.minViews ?? envInt("VIRAL_X_MIN_VIEWS", 50_000);
  const minLikes = opts.minLikes ?? envInt("VIRAL_X_MIN_LIKES", 1_000);
  const regua = reguaDeVideo(opts, minViews, minLikes);
  const projecoes = projecoesDaPagina(results, handle, opts.nowMs);

  const out: RadarCandidate[] = [];
  for (const t of results) {
    if (!t?.id) continue;
    // Reply é conversa, não post — nunca vira candidato.
    if (t.replying_to) continue;

    const createdMs = (t.created_timestamp ?? 0) * 1000;
    if (!createdMs || opts.nowMs - createdMs > windowMs) continue;

    const views = Number.isFinite(t.views) ? Number(t.views) : 0;
    const likes = Number.isFinite(t.likes) ? Number(t.likes) : 0;

    // Vídeo do próprio post ou do citado (mesmo fallback do resolvedor).
    // Fase 14 (1a) — resolvido ANTES do piso: é ele que decide qual piso vale.
    const videoProprio = t.media?.videos?.find((v) => Boolean(v?.url));
    const videoCitado = videoProprio
      ? undefined
      : t.quote?.media?.videos?.find((v) => Boolean(v?.url));
    const rawVideo = videoProprio ?? videoCitado;

    if (rawVideo) {
      if (views < regua.minViews && likes < regua.minLikes) continue;
    } else if (views < minViews && likes < minLikes) {
      continue;
    }

    // Texto combinado com o citado (M-134 — o quote carrega o assunto).
    const outer = stripTrailingTco(t.text?.trim() ?? "");
    const quoted = stripTrailingTco(t.quote?.text?.trim() ?? "");
    const combined =
      outer && quoted && outer !== quoted
        ? `${outer}\n\n[post citado] ${quoted}`
        : outer || quoted;
    // M-189 — CAP DE 500 DECAPITAVA POST-LISTA (caso real do fundador,
    // 30/07: "novamente não puxou os links na legenda"). O post-fonte trazia
    // os 11 repos do GitHub COMPLETOS (nome + estrelas + descrição + URL de
    // cada, ~1.400 chars); o corte em 500 guardava só 2,5 itens — o detector
    // do M-188 via "11 anunciados" no cabeçalho e 2 extraídos, e a legenda
    // não tinha o que entregar. A causa NÃO estava no M-188: o dado já
    // chegava mutilado na origem.
    //
    // 3.000 é folgado pro teto do X (posts longos batem ~2.500 com quote) e
    // barato: este texto vai pro PROMPT (poucos tokens) e pro card do
    // tweet-print, que já trunca VISUALMENTE por conta própria no render.
    // O cap continua existindo como guarda contra payload absurdo.
    const title = combined ? combined.slice(0, 3000) : null;

    // Só vídeo do CDN oficial (anti-SSRF).
    const videoUrl =
      rawVideo?.url && isTwimgUrl(rawVideo.url) ? rawVideo.url : null;

    // URL canônica do post: o campo url do fxtwitter aponta pro AUTOR REAL
    // (repost dedupa contra a mesma URL em qualquer conta da watchlist).
    const sourceUrl =
      t.url && /^https:\/\/(x|twitter)\.com\//i.test(t.url)
        ? t.url
        : `https://x.com/${handle}/status/${t.id}`;

    const author = t.author?.screen_name
      ? `@${t.author.screen_name}`
      : `@${handle}`;

    // Fase 14 (1a) — sinais da leitura. A razão do autor compara este post
    // com os OUTROS posts originais do mesmo autor nesta página.
    const duration = rawVideo?.duration;
    const outrosDoAutor: number[] = [];
    for (const [id, p] of projecoes.get(autorDoPost(t, handle)) ?? []) {
      if (id !== t.id) outrosDoAutor.push(p);
    }
    const sinais = calcularSinais({
      views,
      likes,
      reposts: contagem(t.reposts ?? t.retweets),
      postadoEmMs: createdMs,
      lidoEmMs: opts.nowMs,
      duracaoS: videoUrl ? contagem(duration) : null,
      seguidoresAutor: contagem(t.author?.followers),
      projecoesDosOutros: outrosDoAutor,
    });

    if (videoUrl) {
      if (
        typeof duration === "number" &&
        duration > X_WATCHLIST_MAX_VIDEO_SECONDS
      ) {
        continue; // vídeo longo demais pra reel de recontexto
      }
      // Fase 14 (1a) — o que não serve de matéria-prima pra reel (só na régua
      // do radar; com piso próprio do chamador nada disto se aplica).
      if (regua.minSeconds > 0) {
        // GIF chega do fxtwitter como "vídeo" de duração 0: um laço mudo.
        if (rawVideo?.type === "gif") continue;
        if (typeof duration === "number" && duration < regua.minSeconds) {
          continue; // curto demais pra sustentar um reel
        }
      }
      if (
        regua.descartaSensivel &&
        (t.possibly_sensitive === true ||
          (videoCitado !== undefined && t.quote?.possibly_sensitive === true))
      ) {
        continue; // o X marcou como sensível: não entra na fila automática
      }
      out.push({
        sourcePlatform: "x",
        sourceUrl,
        // A principal chega a 4K; grava a melhor variante até o teto de altura.
        // É OUTRO arquivo do mesmo clipe (o painel e as linhas antigas guardam
        // a principal): por isso a trava de duplicata do M-197 compara o id da
        // mídia, não a URL inteira (normalizeMediaKey, em duplicate-guard.ts).
        videoUrl: pickXVideoVariantUrl(rawVideo, regua.maxHeight) ?? videoUrl,
        audioUrl: null,
        title,
        author,
        score: views,
        thumbnailUrl: rawVideo?.thumbnail_url ?? null,
        openDiscovery: true,
        sinais,
      });
      continue;
    }

    // Vídeo presente mas fora do CDN oficial → descarta (anti-SSRF); não
    // degrada pra print de um post cujo conteúdo é o vídeo.
    if (rawVideo?.url) continue;

    if (!title || title.length < X_TEXT_MIN_CHARS) continue;

    // Foto (1ª do CDN oficial) vira o thumb do card — o print re-resolve o
    // post inteiro na montagem (avatar/nome), igual ao fluxo manual.
    let photoUrl: string | null = null;
    const rawPhoto =
      t.media?.photos?.find((p) => Boolean(p.url))?.url ??
      t.quote?.media?.photos?.find((p) => Boolean(p.url))?.url;
    if (rawPhoto) {
      try {
        if (TWIMG_RE.test(new URL(rawPhoto).hostname)) photoUrl = rawPhoto;
      } catch {
        photoUrl = null;
      }
    }

    out.push({
      sourcePlatform: "x-text",
      sourceUrl,
      videoUrl: null,
      audioUrl: null,
      title,
      author,
      score: views,
      thumbnailUrl: photoUrl,
      openDiscovery: true,
      sinais,
    });
  }
  return out;
}

/**
 * M-182 — Opções da pauta com pisos PRÓPRIOS (mais baixos que o radar).
 * A pauta precisa de volume diário; o radar filtra 50k views / 1k likes —
 * muito alto pra conteúdo de nicho menor que pode render comentário bom.
 * Envs COMMENT_AGENDA_X_MIN_VIEWS / COMMENT_AGENDA_X_MIN_LIKES sobrepõem;
 * defaults propositalmente abaixo do radar (15k views / 300 likes).
 * NÃO altera o comportamento de fetchXWatchlistCandidates (radar M-168).
 *
 * Fase 14 (1a) — o radar ganhou régua própria para o post COM vídeo (5 mil
 * views / 100 curtidas, sem GIF, sem vídeo curto). A pauta NÃO a herda:
 * segue em 15k / 300 para vídeo e texto, lendo como antes (reguaDeVideo).
 */
export interface FetchXAgendaCandidatesOptions {
  handles: string[];
  nowMs?: number;
  minViews?: number;
  minLikes?: number;
  windowHours?: number;
}

/**
 * M-242 — pausa entre contas e espera antes da 2ª tentativa (ms).
 *
 * MEDIDO (25/11/2026): a API pública do fxtwitter responde 404 a chamadas em
 * RAJADA. Como o radar fazia (14 contas em sequência, sem pausa, desistindo no
 * 1º erro) perdia 6 de 14 contas por run — @GoogleDeepMind, @xai,
 * @kimmonismus… — e entregava 12 candidatos / 5 vídeos de IA. Com 2,5 s entre
 * contas e 1 retentativa: 12 de 14 contas, 25 candidatos / 7 vídeos de IA.
 */
export const X_FETCH_PACE_MS_DEFAULT = 2_500;
export const X_FETCH_RETRY_DELAY_MS_DEFAULT = 6_000;

export interface FxTimelineFetch {
  handle: string;
  /** JSON da timeline quando a conta foi lida; null quando falhou nas 2 tentativas. */
  json: unknown | null;
  tentativas: number;
  erro: string | null;
}

/**
 * M-242 — lê as timelines das contas UMA DE CADA VEZ, com pausa entre elas e
 * 1 retentativa por conta. Nunca lança. `sleep` e `fetchFn` injetáveis (teste).
 * Custo: a pausa é relógio, não CPU — ~2,5 s × contas no run diário do radar.
 */
export async function fetchFxTimelinesPaced(
  handles: readonly string[],
  opts: {
    paceMs?: number;
    retryDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    fetchFn?: typeof fetch;
  } = {}
): Promise<FxTimelineFetch[]> {
  const pace = opts.paceMs ?? envInt("VIRAL_X_PACE_MS", X_FETCH_PACE_MS_DEFAULT);
  const retryDelay =
    opts.retryDelayMs ?? envInt("VIRAL_X_RETRY_DELAY_MS", X_FETCH_RETRY_DELAY_MS_DEFAULT);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchFn = opts.fetchFn ?? fetch;
  const out: FxTimelineFetch[] = [];
  let primeira = true;
  for (const raw of handles) {
    const handle = raw.trim().replace(/^@/, "");
    if (!handle) continue;
    if (!primeira && pace > 0) await sleep(pace);
    primeira = false;
    const r: FxTimelineFetch = { handle, json: null, tentativas: 0, erro: null };
    for (let t = 1; t <= 2; t++) {
      r.tentativas = t;
      try {
        const res = await fetchFn(
          `https://api.fxtwitter.com/2/profile/${encodeURIComponent(handle)}/statuses`,
          {
            headers: { "User-Agent": FX_USER_AGENT },
            signal: AbortSignal.timeout(15_000),
          }
        );
        if (res.ok) {
          r.json = await res.json();
          r.erro = null;
          break;
        }
        r.erro = `respondeu ${res.status}`;
      } catch (err) {
        r.erro = `falhou (${err instanceof Error ? err.message : String(err)})`;
      }
      if (t < 2 && retryDelay > 0) await sleep(retryDelay);
    }
    out.push(r);
  }
  return out;
}

/**
 * M-182 — Busca posts do X para a pauta de comentários com pisos próprios.
 * Reutiliza mapFxTimeline (mesma infra do fxtwitter do radar) mas com pisos
 * mais baixos via opts, evitando alterar a assinatura do radar (M-168).
 * Falha POR CONTA é isolada; TODAS falhando → log destacado. Nunca lança.
 */
export async function fetchXAgendaCandidates(
  opts: FetchXAgendaCandidatesOptions
): Promise<RadarCandidate[]> {
  const {
    handles,
    nowMs = Date.now(),
    minViews = Number(process.env.COMMENT_AGENDA_X_MIN_VIEWS ?? "15000"),
    minLikes = Number(process.env.COMMENT_AGENDA_X_MIN_LIKES ?? "300"),
    windowHours = 48,
  } = opts;

  // Fase 14 (1a) — os dois pisos vão SEMPRE explícitos: é isso que mantém a
  // pauta na leitura de antes (reguaDeVideo). Post com vídeo usa este mesmo
  // piso, e GIF, vídeo curto ou marcado como sensível seguem sendo alvo de
  // comentário — as regras de vídeo do radar não valem aqui.
  const mapOpts: MapFxTimelineOptions = {
    nowMs,
    minViews: Number.isFinite(minViews) && minViews >= 0 ? minViews : 15_000,
    minLikes: Number.isFinite(minLikes) && minLikes >= 0 ? minLikes : 300,
    windowHours,
  };

  const all: RadarCandidate[] = [];
  let failures = 0;
  // M-242 — leitura compassada (pausa + 1 retentativa): em rajada o fxtwitter
  // devolvia 404 a quase metade das contas.
  for (const r of await fetchFxTimelinesPaced(handles)) {
    if (!r.json) {
      failures++;
      console.warn(`[x-watchlist] M-182: @${r.handle} ${r.erro} (${r.tentativas} tentativas) — pulando`);
      continue;
    }
    all.push(...mapFxTimeline(r.json, r.handle, mapOpts));
  }

  if (handles.length > 0 && failures >= handles.length) {
    console.warn(
      "[x-watchlist] M-182: TODAS as contas falharam — fxtwitter possivelmente " +
        "quebrado/rotacionado. Fonte X zerada neste run da pauta."
    );
  }

  return all;
}

/**
 * Busca os posts recentes das contas da watchlist via fxtwitter. Falha POR
 * CONTA é isolada (loga e segue); TODAS as contas falhando no mesmo run gera
 * o log destacado de "fxtwitter possivelmente quebrado" — o sinal pra trocar
 * de infra, não um silêncio. Nunca lança.
 */
export async function fetchXWatchlistCandidates(
  handles: string[],
  nowMs: number = Date.now()
): Promise<RadarCandidate[]> {
  const all: RadarCandidate[] = [];
  let failures = 0;
  // M-242 — leitura compassada (pausa + 1 retentativa). Sem pausa, o radar
  // perdia 6 de 14 contas por run (medido em 25/11/2026).
  for (const r of await fetchFxTimelinesPaced(handles)) {
    if (!r.json) {
      failures++;
      console.warn(`[x-watchlist] @${r.handle} ${r.erro} (${r.tentativas} tentativas) — pulando`);
      continue;
    }
    all.push(...mapFxTimeline(r.json, r.handle, { nowMs }));
  }
  console.log(
    `[x-watchlist] M-242: ${handles.length - failures}/${handles.length} contas lidas, ${all.length} candidatos`
  );
  if (handles.length > 0 && failures >= handles.length) {
    // Diagnóstico honesto (doutrina "o card nunca mente"): todas as contas
    // falhando = o fxtwitter provavelmente quebrou/rotacionou (fragilidade
    // conhecida da infra não-oficial). A fonte volta sozinha quando o
    // projeto fxtwitter se atualizar; se persistir dias, avaliar alternativa.
    console.warn(
      "[x-watchlist] TODAS as contas falharam — fxtwitter possivelmente " +
        "quebrado/rotacionado (M-168). Fonte X zerada neste run; " +
        "as outras fontes seguem."
    );
  }
  return all;
}
