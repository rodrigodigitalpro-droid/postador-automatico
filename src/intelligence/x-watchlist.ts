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
//
// Fase 14 (1b) — LEITOR RESILIENTE E BANCO DE CONTAS. MEDIDO em produção em
// 01/12/2026 (IP de datacenter do Trigger.dev, já com o M-242 no ar): com
// pausa de 2,5 s e 1 retentativa no MESMO endpoint, 11 de 18 contas falharam
// (404 ou 500) e a varredura levou 150 s para 4 candidatos. Repetir o mesmo
// endpoint logo em seguida não resolve: /statuses e /media falham em momentos
// diferentes, um serve de segunda tentativa do outro. Por isso a 2ª tentativa
// vai ao OUTRO endpoint, cada requisição tem 8 s, a leitura tem orçamento de
// tempo e o que sobra dele vira uma 2ª passada só nas contas que falharam
// (fetchFxTimelinesPaced). A lista ganhou um BANCO de contas e a ordem de
// leitura virou rodízio (planXWatchlistSweep); readXWatchlist devolve os
// candidatos e a leitura conta a conta.
// FALHA DE LEITURA NUNCA REBAIXA CONTA: 404 não quer dizer que a conta não
// existe (o fxtwitter responde "User not found" para conta que existe). Quem
// não foi lida volta em `leitura.pendentes`; devolvida em `pendentes` na
// varredura seguinte, entra PRIMEIRO.
//
// Fase 14 (1b, revisão) — A VARREDURA TEM MEMÓRIA. A casca
// (fetchXWatchlistCandidates) fazia sempre varredura completa e não levava
// nada de uma para a outra: em produção o rodízio nunca rodava, as quentes
// nunca eram lidas do banco de dados e, quando o orçamento acabava na 1ª
// passada, ficava sem tentativa sempre o mesmo fim de fila. Quem a task chama
// agora é runXWatchlistSweep: lê a memória (tabela x_watchlist_sweeps, uma
// linha por varredura), devolve as pendentes da anterior, decide se esta é a
// completa do dia, desloca a semente pela rodada e grava a própria leitura.
// A varredura de RODÍZIO ganhou orçamento próprio (150 s): com os 300 s da
// completa ela custava o mesmo que a completa e, no perfil medido do
// datacenter, ficava colada no teto em TODA varredura.
//
// Fase 14 (1c) — A CONTA LIDA VIAJA NO CANDIDATO. No repost, `author` é o
// autor ORIGINAL do post (é dele o crédito na legenda); a conta em cuja página
// o post apareceu se perdia, e quem rende por repost (curadoria como a de
// @_akhaliq) nunca virava conta "quente". mapFxTimeline carimba `contaLida`
// em todo candidato; a task da varredura a grava ao inserir o candidato, na
// tabela de apoio (viral_candidate_signals.source_handle, pelo módulo
// radar-signals.ts), e loadHotXAuthors passa a contar a conta lida junto do
// autor.
//
// O banco de dados só entra em loadHotXAuthors e na memória da varredura
// (loadXSweepState / recordXSweep), com import LAZY (mesmo padrão de
// media-usage.ts): o resto do módulo segue testável sem DATABASE_URL. Os
// sinais do candidato são lidos por radar-signals.ts, que tem o próprio
// import lazy e o próprio try/catch.
import { and, eq, gte, inArray, ne, or } from "drizzle-orm";
import {
  rotateQueries,
  rotationWindowIndex,
  EXPIRED_FAIL_REASON,
  type RadarCandidate,
} from "./viral-radar.js";
import { envEnum, envFlag, envInt } from "../config/env.js";
import { calcularSinais, idadeEmHoras, projecao } from "./radar-prescore.js";
import { loadSignals } from "./radar-signals.js";

/** User-Agent próprio (mesma régua do resolvedor manual do web). */
const FX_USER_AGENT = "PostadorAutomatico/1.0 (radar de virais)";

/** Só mídia servida pelo CDN oficial do X (allowlist anti-SSRF — espelha
 * TWIMG_RE do web/lib/x-video.ts e o SAFE_MEDIA_HOSTS do motor). */
const TWIMG_RE = /(^|\.)twimg\.com$/i;

/**
 * Handle limpo: sem espaço e sem @ na frente — quantos vierem ("@@conta" e
 * "@ conta" também). É a ÚNICA limpeza de handle do leitor (revisão do 1b): o
 * plano da varredura e a leitura compassada passam a lista por esta mesma
 * função. Antes cada um tirava um "@" por conta própria, e uma entrada torta
 * em VIRAL_X_WATCHLIST ("@@") sumia num lugar e não no outro, deslocando as
 * contas seguintes. Limpar duas vezes dá o mesmo que limpar uma.
 */
function limparHandle(raw: unknown): string {
  return String(raw ?? "")
    .replace(/^[@\s]+/, "")
    .trimEnd();
}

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

/**
 * Fase 14 (1b) — BANCO DE CONTAS: reservas que ampliam a oferta de vídeo e
 * entram na varredura por cota (VIRAL_X_BANK_PER_SWEEP). Ficam SEPARADAS das
 * sementes de propósito: estão em teste, fora da curadoria original.
 *
 * NÃO SÃO AUTOR CONFIÁVEL: isXTrendCandidate (x-trends-only.ts) segue
 * confiando só em DEFAULT_X_WATCHLIST. O post de uma conta do banco só entra
 * na fila do dono com sinal forte de IA no texto, como o de qualquer conta de
 * fora. Promover uma conta = movê-la para DEFAULT_X_WATCHLIST.
 *
 * Essa prova de tema é do regime X_TRENDS_ONLY (default ligado). Com ele
 * desligado, a varredura não pede sinal de IA a conta nenhuma — só o juiz
 * filtra. Por isso, com X_TRENDS_ONLY=off o BANCO DESLIGA SOZINHO
 * (cotaPadraoDoBanco): o kill-switch do M-239 continua sendo uma flag só, e
 * a varredura volta a ler apenas as sementes.
 */
export const X_WATCHLIST_BANCO = [
  "_akhaliq",
  "bilawalsidhu",
  "TheHumanoidHub",
  "LumaLabsAI",
  "heyshrutimishra",
  "UnitreeRobotics",
  "aisearchio",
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
 * Fase 14 (1c) — todo candidato sai também com `contaLida`: o `handle` desta
 * página, sem @. É a conta que foi LIDA; no repost ela não é o `author`.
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
  // Fase 14 (1c) — a conta LIDA: a dona desta página, com a mesma limpeza de
  // handle do plano da varredura. Vai em todo candidato da página.
  const contaLida = limparHandle(handle) || undefined;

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
        contaLida,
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
      contaLida,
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
 *
 * Fase 14 (1b) — a pausa vale entre QUAISQUER duas requisições (a rajada é que
 * derruba). A espera de 6 s só vale quando a 2ª tentativa repete o MESMO
 * endpoint (VIRAL_X_READ_MODE=statuses ou media): no modo alternado ela vai ao
 * outro endpoint depois da pausa normal — esperar mais no mesmo lugar não
 * recuperava a conta.
 */
export const X_FETCH_PACE_MS_DEFAULT = 2_500;
export const X_FETCH_RETRY_DELAY_MS_DEFAULT = 6_000;

/**
 * Os dois endpoints de timeline do fxtwitter (/2/profile/{handle}/…), com o
 * MESMO formato de resposta ({ code, results, cursor } — conferido em
 * 01/12/2026): /statuses traz 18 a 22 posts (texto e mídia, com respostas e
 * reposts); /media traz 9 a 13, só os que têm mídia.
 */
export type FxEndpoint = "statuses" | "media";

/**
 * Fase 14 (1b) — modos de leitura (env VIRAL_X_READ_MODE):
 *   • "statuses" — só /statuses; a 2ª tentativa repete o endpoint depois de
 *     VIRAL_X_RETRY_DELAY_MS. É a leitura do M-242 (o valor de rollback);
 *   • "media"    — só /media, na mesma mecânica;
 *   • "alternado" (default) — a 2ª tentativa vai ao OUTRO endpoint.
 */
export const X_READ_MODES = ["statuses", "media", "alternado"] as const;
export type FxReadMode = (typeof X_READ_MODES)[number];
export const X_READ_MODE_DEFAULT: FxReadMode = "alternado";

/**
 * Fase 14 (1b) — timeout de CADA requisição ao fxtwitter (era 15 s). MEDIDO em
 * 01/12/2026: a falha típica chega em ~3 s (404 com corpo) e a leitura boa em
 * 2 a 4 s. Com 15 s, 25 contas travadas nas duas tentativas somavam 960 s
 * (25 × 36 s + 24 pausas) — mais que os 900 s de maxDuration da varredura.
 * Não tem flag: vale em todos os modos.
 */
export const X_FETCH_TIMEOUT_MS = 8_000;

/**
 * Fase 14 (1b) — orçamento de tempo da leitura inteira (env
 * VIRAL_X_SWEEP_BUDGET_MS). É teto DURO: uma tentativa só começa se couber
 * inteira (espera + timeout) no que resta. O que sobra depois da 1ª passada
 * paga a 2ª. Com 0 não há teto NEM 2ª passada — a leitura de antes.
 */
export const X_SWEEP_BUDGET_MS_DEFAULT = 300_000;

/** Motivo gravado na conta que nem chegou a ser tentada: o orçamento acabou antes. */
export const X_FETCH_NO_BUDGET_REASON = "sem tempo no orçamento da varredura";

export interface FxTimelineFetch {
  handle: string;
  /** JSON da timeline quando a conta foi lida; null quando não foi. */
  json: unknown | null;
  /** Requisições feitas para a conta, somando as duas passadas (0 = faltou tempo). */
  tentativas: number;
  /** Motivo da última falha; null quando a conta foi lida. */
  erro: string | null;
  /** Fase 14 (1b) — endpoint que entregou a página; null quando não foi lida. */
  endpoint: FxEndpoint | null;
  /** Passada em que a conta foi lida; null quando não foi lida. */
  passada: 1 | 2 | null;
  /** Requisições por endpoint nas duas passadas — a base da medição em produção. */
  tentativasPorEndpoint: Record<FxEndpoint, number>;
}

/** Opções da leitura compassada. Tudo injetável: os testes não tocam a rede nem o relógio. */
export interface FxPacedReadOptions {
  paceMs?: number;
  retryDelayMs?: number;
  /** Timeout de cada requisição (default X_FETCH_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Orçamento da leitura inteira; 0 = sem teto e sem 2ª passada (default: env VIRAL_X_SWEEP_BUDGET_MS). */
  budgetMs?: number;
  /** Default: env VIRAL_X_READ_MODE. */
  modo?: FxReadMode;
  sleep?: (ms: number) => Promise<void>;
  fetchFn?: typeof fetch;
  /** Relógio em ms (default Date.now) — é com ele que o orçamento é medido. */
  agora?: () => number;
}

/**
 * Fase 14 (1b) — PURA. Os endpoints das (até) duas tentativas de uma conta
 * numa passada. Nos modos de um endpoint só, é ele duas vezes. No alternado, a
 * conta começa pelo endpoint que NÃO foi o último tentado nela:
 *   • 1ª passada (nada tentado): /statuses e depois /media. /statuses vai na
 *     frente porque é a página completa — texto e mídia, e mais posts do
 *     autor para a razão do autor (radar-prescore);
 *   • 2ª passada: a última tentativa da 1ª foi /media, então recomeça por
 *     /statuses — o endpoint que está há mais tempo sem ser tentado.
 */
export function fxEndpointOrder(
  modo: FxReadMode,
  ultimoTentado: FxEndpoint | null
): [FxEndpoint, FxEndpoint] {
  if (modo !== "alternado") return [modo, modo];
  const primeiro: FxEndpoint = ultimoTentado === "statuses" ? "media" : "statuses";
  return [primeiro, primeiro === "statuses" ? "media" : "statuses"];
}

/**
 * M-242 — lê as timelines das contas UMA DE CADA VEZ, com pausa entre as
 * requisições e 2 tentativas por conta. Nunca lança. `sleep`, `fetchFn` e
 * `agora` injetáveis (teste). Custo: a pausa é relógio, não CPU.
 *
 * Fase 14 (1b) — LEITOR RESILIENTE:
 *   • a 2ª tentativa vai ao OUTRO endpoint (modo alternado), sem a espera de
 *     6 s no mesmo;
 *   • cada requisição tem 8 s (X_FETCH_TIMEOUT_MS);
 *   • a leitura tem ORÇAMENTO de tempo. Quando ele acaba, as contas que
 *     faltam ficam sem tentativa (X_FETCH_NO_BUDGET_REASON) — a ordem de
 *     `handles` é a prioridade;
 *   • 2ª PASSADA: com o que sobra do orçamento, relê SÓ as contas que
 *     falharam, na mesma ordem, de novo com até 2 tentativas.
 * Devolve uma linha por conta, na ordem de `handles`, dizendo por qual
 * endpoint e em qual passada ela foi lida (summarizeFxReads faz a conta).
 *
 * Com VIRAL_X_READ_MODE=statuses e VIRAL_X_SWEEP_BUDGET_MS=0 a sequência de
 * requisições e de esperas é a do M-242, uma a uma.
 */
export async function fetchFxTimelinesPaced(
  handles: readonly string[],
  opts: FxPacedReadOptions = {}
): Promise<FxTimelineFetch[]> {
  const pace = opts.paceMs ?? envInt("VIRAL_X_PACE_MS", X_FETCH_PACE_MS_DEFAULT);
  const retryDelay =
    opts.retryDelayMs ?? envInt("VIRAL_X_RETRY_DELAY_MS", X_FETCH_RETRY_DELAY_MS_DEFAULT);
  const modo =
    opts.modo ?? envEnum("VIRAL_X_READ_MODE", X_READ_MODES, X_READ_MODE_DEFAULT);
  const orcamento =
    opts.budgetMs ?? envInt("VIRAL_X_SWEEP_BUDGET_MS", X_SWEEP_BUDGET_MS_DEFAULT);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchFn = opts.fetchFn ?? fetch;
  const agora = opts.agora ?? Date.now;

  const comTeto = orcamento > 0;
  const timeoutPedido =
    opts.timeoutMs !== undefined && opts.timeoutMs > 0 ? opts.timeoutMs : X_FETCH_TIMEOUT_MS;
  // Orçamento menor que o timeout: a requisição não pode durar mais que ele.
  const timeoutMs = comTeto ? Math.min(timeoutPedido, orcamento) : timeoutPedido;
  const inicio = agora();
  /** Uma tentativa só começa se couber INTEIRA (espera + timeout) no que resta. */
  const cabe = (esperaMs: number) =>
    !comTeto || orcamento - (agora() - inicio) >= esperaMs + timeoutMs;

  interface Conta {
    r: FxTimelineFetch;
    /** Último endpoint tentado nesta conta (decide por onde a 2ª passada começa). */
    ultimo: FxEndpoint | null;
  }
  const contas: Conta[] = [];
  for (const raw of handles) {
    const handle = limparHandle(raw);
    if (!handle) continue;
    contas.push({
      r: {
        handle,
        json: null,
        tentativas: 0,
        erro: null,
        endpoint: null,
        passada: null,
        tentativasPorEndpoint: { statuses: 0, media: 0 },
      },
      ultimo: null,
    });
  }

  /** Já houve requisição? A pausa vem ENTRE requisições, não antes da primeira. */
  let chamou = false;

  const tentar = async (c: Conta, endpoint: FxEndpoint, passada: 1 | 2): Promise<boolean> => {
    chamou = true;
    c.ultimo = endpoint;
    c.r.tentativas++;
    c.r.tentativasPorEndpoint[endpoint]++;
    try {
      const res = await fetchFn(
        `https://api.fxtwitter.com/2/profile/${encodeURIComponent(c.r.handle)}/${endpoint}`,
        {
          headers: { "User-Agent": FX_USER_AGENT },
          signal: AbortSignal.timeout(timeoutMs),
        }
      );
      if (res.ok) {
        const json: unknown = await res.json();
        if (json) {
          c.r.json = json;
          c.r.erro = null;
          c.r.endpoint = endpoint;
          c.r.passada = passada;
          return true;
        }
        c.r.erro = "respondeu 200 sem corpo";
      } else {
        c.r.erro = `respondeu ${res.status}`;
      }
    } catch (err) {
      c.r.erro = `falhou (${err instanceof Error ? err.message : String(err)})`;
    }
    return false;
  };

  /**
   * Lê UMA conta numa passada, com até 2 tentativas. Devolve false quando nem
   * a 1ª tentativa coube no orçamento — daí em diante nada mais cabe, e a
   * passada para.
   */
  const lerConta = async (c: Conta, passada: 1 | 2): Promise<boolean> => {
    const [primeiro, segundo] = fxEndpointOrder(modo, c.ultimo);
    const pausa = chamou ? pace : 0;
    if (!cabe(pausa)) return false;
    if (pausa > 0) await sleep(pausa);
    if (await tentar(c, primeiro, passada)) return true;
    // Mesmo endpoint: a espera longa do M-242. Outro endpoint: só a pausa normal.
    const espera = segundo === primeiro ? retryDelay : pace;
    if (!cabe(espera)) return true;
    if (espera > 0) await sleep(espera);
    await tentar(c, segundo, passada);
    return true;
  };

  for (const c of contas) {
    if (!(await lerConta(c, 1))) break;
  }
  // 2ª passada: só as que falharam, e só enquanto houver orçamento. Sem
  // orçamento definido (0) não há 2ª passada — é a leitura de antes.
  if (comTeto) {
    for (const c of contas) {
      if (c.r.json !== null) continue;
      if (!(await lerConta(c, 2))) break;
    }
  }

  for (const c of contas) {
    if (c.r.json === null && c.r.tentativas === 0) c.r.erro = X_FETCH_NO_BUDGET_REASON;
  }
  return contas.map((c) => c.r);
}

/** Acertos e tentativas de um endpoint numa leitura. */
export interface FxEndpointStats {
  /** Requisições feitas neste endpoint (as duas passadas). */
  tentativas: number;
  /** Contas lidas por ele na 1ª passada. */
  lidasNa1a: number;
  /** Contas recuperadas por ele na 2ª passada. */
  recuperadasNa2a: number;
}

/** Resumo de uma leitura compassada — o que o log final e o chamador usam. */
export interface FxReadSummary {
  contas: number;
  lidasNa1a: number;
  recuperadasNa2a: number;
  semLeitura: number;
  /** Das sem leitura, quantas nem foram tentadas (o orçamento acabou antes). */
  semTentativa: number;
  porEndpoint: Record<FxEndpoint, FxEndpointStats>;
}

/**
 * Fase 14 (1b) — PURA. Conta o que a leitura rendeu por passada e por
 * endpoint. É o que deixa medir em produção qual endpoint acerta mais do IP
 * de datacenter (do IP residencial a mesma leitura acerta bem mais).
 */
export function summarizeFxReads(leituras: readonly FxTimelineFetch[]): FxReadSummary {
  const resumo: FxReadSummary = {
    contas: leituras.length,
    lidasNa1a: 0,
    recuperadasNa2a: 0,
    semLeitura: 0,
    semTentativa: 0,
    porEndpoint: {
      statuses: { tentativas: 0, lidasNa1a: 0, recuperadasNa2a: 0 },
      media: { tentativas: 0, lidasNa1a: 0, recuperadasNa2a: 0 },
    },
  };
  for (const r of leituras) {
    resumo.porEndpoint.statuses.tentativas += r.tentativasPorEndpoint.statuses;
    resumo.porEndpoint.media.tentativas += r.tentativasPorEndpoint.media;
    if (r.json && r.endpoint) {
      if (r.passada === 2) {
        resumo.recuperadasNa2a++;
        resumo.porEndpoint[r.endpoint].recuperadasNa2a++;
      } else {
        resumo.lidasNa1a++;
        resumo.porEndpoint[r.endpoint].lidasNa1a++;
      }
    } else {
      resumo.semLeitura++;
      if (r.tentativas === 0) resumo.semTentativa++;
    }
  }
  return resumo;
}

/** PURA — o resumo numa linha de log (o "log final" da leitura). */
export function formatFxReadSummary(resumo: FxReadSummary): string {
  const { statuses, media } = resumo.porEndpoint;
  const acertos = (e: FxEndpointStats) => e.lidasNa1a + e.recuperadasNa2a;
  const semTentativa =
    resumo.semTentativa > 0 ? ` (${resumo.semTentativa} sem tentativa: faltou tempo)` : "";
  return (
    `${resumo.lidasNa1a + resumo.recuperadasNa2a}/${resumo.contas} contas lidas — ` +
    `lidas na 1ª passada: ${resumo.lidasNa1a} ` +
    `(statuses ${statuses.lidasNa1a}, media ${media.lidasNa1a}); ` +
    `recuperadas na 2ª: ${resumo.recuperadasNa2a} ` +
    `(statuses ${statuses.recuperadasNa2a}, media ${media.recuperadasNa2a}); ` +
    `sem leitura: ${resumo.semLeitura}${semTentativa}; ` +
    `acertos por requisição: statuses ${acertos(statuses)}/${statuses.tentativas}, ` +
    `media ${acertos(media)}/${media.tentativas}`
  );
}

/**
 * Fase 14 (1b, revisão) — A LEITURA DA PAUTA NÃO OBEDECE ÀS FLAGS DO RADAR.
 * A pauta usa o leitor resiliente (2ª tentativa no outro endpoint, 2ª
 * passada), mas com modo FIXO e orçamento PRÓPRIO:
 *   • VIRAL_X_READ_MODE=media serve para medir o endpoint no radar; na pauta
 *     ele tiraria todo post de texto (o /media só traz post com mídia);
 *   • os 300 s da varredura são demais para a task da pauta (maxDuration de
 *     600 s, e a parte que não é do X já leva ~163 s de mediana): aqui a
 *     leitura do X para em 120 s, e o perfil que ficou sem tempo é só pulado.
 * Conta recuperada por /media entrega só os posts com mídia: para a pauta é
 * menos alvo, não alvo errado. O ritmo (VIRAL_X_PACE_MS e
 * VIRAL_X_RETRY_DELAY_MS) segue o do M-242.
 */
export const X_AGENDA_READ_MODE: FxReadMode = "alternado";
export const X_AGENDA_BUDGET_MS = 120_000;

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
  // Fase 14 (1b) — a pauta usa o MESMO leitor resiliente do radar (outro
  // endpoint na 2ª tentativa, orçamento, 2ª passada), com modo e orçamento
  // próprios: as flags VIRAL_X_READ_MODE e VIRAL_X_SWEEP_BUDGET_MS são do
  // radar e não mexem aqui (X_AGENDA_READ_MODE / X_AGENDA_BUDGET_MS). O banco
  // de contas e o rodízio NÃO valem aqui: a pauta lê exatamente os perfis que
  // recebeu.
  const lidas = await fetchFxTimelinesPaced(handles, {
    modo: X_AGENDA_READ_MODE,
    budgetMs: X_AGENDA_BUDGET_MS,
  });
  for (const r of lidas) {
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

// ============================================================
// Fase 14 (1b) — BANCO DE CONTAS E RODÍZIO
// ============================================================

/** Teto de contas lidas por varredura (env VIRAL_X_MAX_ACCOUNTS_PER_SWEEP; 0 = sem teto). */
export const X_MAX_ACCOUNTS_PER_SWEEP_DEFAULT = 25;

/** Contas do banco por varredura de rodízio (env VIRAL_X_BANK_PER_SWEEP; 0 = banco desligado). */
export const X_BANK_PER_SWEEP_DEFAULT = 6;

/**
 * Fase 14 (1b, revisão) — A VARREDURA DE RODÍZIO TEM ORÇAMENTO PRÓPRIO (env
 * VIRAL_X_ROTATION_BUDGET_MS): metade do da completa.
 *
 * SIMULADO na revisão com a função real e relógio de mentira, no perfil
 * medido do datacenter (7 de 18 contas respondendo, ~39% das requisições;
 * acerto em 2,5 s, falha em 3,2 s): com os 300 s da completa, a varredura de
 * rodízio — que planeja 24 das 25 contas — levava 273 s em média, o mesmo que
 * a completa (279 s), ~125 s disso em pausas, que são relógio cobrado. Com 6
 * varreduras por dia eram ~1.650 s/dia só de leitura. Com 150 s ela fica em
 * ~143 s nesse perfil (~118 s quando o fxtwitter responde tudo) e NUNCA passa
 * de 150 s: no pior caso, 300 + 5 × 150 = 1.050 s/dia.
 *
 * O orçamento corta o TEMPO, não a lista: a varredura lê, na ordem do plano
 * (pendentes, quentes, rodízio), quantas contas couberem. Quem ficou sem
 * tentativa volta como pendente e entra na frente na seguinte — a memória das
 * varreduras é que faz o rodízio fechar. Na mesma simulação, com 6 varreduras
 * por dia, cada semente é lida ~3 vezes por dia e cada conta do banco ~2.
 *
 * Um teto de CONTAS menor só para o rodízio (12, por exemplo) foi simulado e
 * descartado: como as sementes passam na frente do banco, o banco só era lido
 * na completa (1 vez por dia), e o custo no pior caso era o mesmo.
 *
 * Vale o MENOR dos orçamentos ligados — o do rodízio nunca passa do geral.
 * 0 = sem orçamento próprio: a de rodízio usa o da completa (como era antes
 * deste ajuste).
 */
export const X_ROTATION_BUDGET_MS_DEFAULT = 150_000;

/** Janela das contas "quentes": autor com candidato inserido nos últimos N dias. */
export const X_HOT_WINDOW_DAYS = 7;

/**
 * Por que a conta entrou na varredura:
 *   • "pendente" — não foi lida na varredura anterior (entra PRIMEIRO);
 *   • "quente"   — o autor rendeu candidato nos últimos 7 dias;
 *   • "completa" — varredura completa: entra na ordem da lista;
 *   • "rodizio"  — o resto, na ordem sorteada pela semente da varredura.
 */
export type XSweepMotivo = "pendente" | "quente" | "completa" | "rodizio";

/** Uma conta no plano da varredura. */
export interface XSweepConta {
  /** Handle sem @, como está na lista. */
  handle: string;
  origem: "semente" | "banco";
  motivo: XSweepMotivo;
}

export interface XSweepPlanInput {
  /** Sementes (DEFAULT_X_WATCHLIST ou a env VIRAL_X_WATCHLIST). */
  sementes: readonly string[];
  /** Banco de contas. Conta que também é semente vale como semente. */
  banco?: readonly string[];
  /** 1ª varredura do dia: lê todas, na ordem da lista. */
  completa: boolean;
  /** Autores quentes (com ou sem @, sem diferenciar maiúsculas). */
  quentes?: readonly string[];
  /**
   * Contas que ficaram sem leitura na varredura anterior, NA ORDEM de
   * prioridade: a primeira da lista é a primeira a ser lida.
   */
  pendentes?: readonly string[];
  /** Semente do rodízio (rotationWindowIndex). */
  seed: number;
  /** Teto de contas da varredura; 0 = sem teto. */
  maxContas: number;
  /** Cota do banco na varredura de rodízio; 0 = banco desligado. */
  bancoPorVarredura: number;
}

export interface XSweepPlan {
  /** Contas a ler, JÁ na ordem de leitura (a ordem é a prioridade). */
  contas: XSweepConta[];
  /** Contas da lista que ficaram fora desta varredura (cota do banco ou teto). */
  fora: XSweepConta[];
}

/** Chave de comparação de um handle: limpo (limparHandle) e em minúsculas. */
function chaveDaConta(handle: string): string {
  return limparHandle(handle).toLowerCase();
}

/** Handles distintos de uma lista (sem @), pulando os que já apareceram em `vistas`. */
function contasDistintas(lista: readonly string[], vistas: Set<string>): string[] {
  const out: string[] = [];
  for (const raw of lista) {
    const handle = limparHandle(raw);
    const chave = handle.toLowerCase();
    if (!handle || vistas.has(chave)) continue;
    vistas.add(chave);
    out.push(handle);
  }
  return out;
}

/** Ordem de leitura por motivo: pendente, depois quente, depois o resto. */
const PESO_DO_MOTIVO: Record<XSweepMotivo, number> = {
  pendente: 0,
  quente: 1,
  completa: 2,
  rodizio: 2,
};

/**
 * Fase 14 (1b) — PURA. Decide QUAIS contas a varredura lê e EM QUE ORDEM.
 *
 *   • 1ª varredura do dia (`completa`): todas as sementes e o banco inteiro,
 *     na ordem da lista.
 *   • Demais: as QUENTES primeiro (o autor rendeu candidato nos últimos 7
 *     dias) e depois o resto em RODÍZIO — sorteado pela semente, com o mesmo
 *     sorteio das buscas do YouTube (rotateQueries). O banco entra até a cota
 *     (`bancoPorVarredura`).
 *   • Nas duas: quem ficou sem leitura na varredura anterior (`pendentes`)
 *     vai PRIMEIRO, na ordem em que a lista veio. É o inverso de rebaixar —
 *     falha de leitura é problema do fxtwitter, não da conta, e nada aqui tira
 *     uma conta da lista por isso.
 *   • O teto (`maxContas`) corta o FIM da fila; sementes passam na frente do
 *     banco. O que não coube sai em `fora`.
 *
 * Revisão do 1b — NO RODÍZIO AS PENDENTES PASSAM NA FRENTE EM ATÉ METADE DAS
 * VAGAS (metade do teto ou, se a lista for menor, metade da lista). A
 * varredura de rodízio tem orçamento curto, e do datacenter há conta que
 * falha varredura após varredura ("User not found" para conta que existe):
 * sem esse limite, uma dúzia delas gastaria o tempo todo e a varredura não
 * renderia nada. A outra metade é de quem pode render (quentes e rodízio). A
 * pendente que não coube na frente disputa o resto como qualquer conta e, se
 * não for lida, CONTINUA pendente (readXWatchlist a devolve em `pendentes`):
 * não perde a vez. Na varredura completa não há limite — ela lê todas.
 *
 * A ORDEM IMPORTA mesmo quando todas cabem: a leitura tem orçamento de tempo
 * (fetchFxTimelinesPaced) e, se ele acabar, quem fica sem tentativa é o fim
 * da fila.
 *
 * `bancoPorVarredura` 0 desliga o banco em TODA varredura, e sem semente não
 * há varredura (o banco só complementa). Com banco desligado, sem teto e
 * `completa`, o plano é a lista de sementes na ordem em que veio — a leitura
 * de antes.
 */
export function planXWatchlistSweep(input: XSweepPlanInput): XSweepPlan {
  const vistas = new Set<string>();
  const sementes = contasDistintas(input.sementes, vistas);
  const bancoLigado = input.bancoPorVarredura > 0 && sementes.length > 0;
  const banco = bancoLigado ? contasDistintas(input.banco ?? [], vistas) : [];
  const quentes = new Set((input.quentes ?? []).map(chaveDaConta));
  const cotaDoBanco = input.completa ? Infinity : input.bancoPorVarredura;
  const teto = input.maxContas > 0 ? input.maxContas : Infinity;

  const emOrdem = (lista: string[]) =>
    input.completa ? lista : rotateQueries(lista, lista.length, input.seed);
  // Ordem de base: sementes na frente do banco.
  const base = [
    ...emOrdem(sementes).map((handle) => ({ handle, origem: "semente" as const })),
    ...emOrdem(banco).map((handle) => ({ handle, origem: "banco" as const })),
  ];

  // Fila das pendentes: a posição na lista recebida é a vez de cada uma. Só
  // conta quem está nesta varredura (conta que saiu da lista não ocupa vaga).
  const nestaVarredura = new Set(base.map((c) => chaveDaConta(c.handle)));
  const vagasNaFrente = input.completa
    ? Infinity
    : Math.ceil(Math.min(teto, base.length) / 2);
  const vezDaPendente = new Map<string, number>();
  for (const raw of input.pendentes ?? []) {
    if (vezDaPendente.size >= vagasNaFrente) break;
    const chave = chaveDaConta(raw);
    if (!nestaVarredura.has(chave) || vezDaPendente.has(chave)) continue;
    vezDaPendente.set(chave, vezDaPendente.size);
  }

  const motivoDe = (handle: string): XSweepMotivo => {
    const chave = chaveDaConta(handle);
    if (vezDaPendente.has(chave)) return "pendente";
    if (quentes.has(chave)) return "quente";
    return input.completa ? "completa" : "rodizio";
  };
  const vez = (c: XSweepConta) => vezDaPendente.get(chaveDaConta(c.handle)) ?? 0;

  // Pendentes pela vez; dentro dos outros motivos a ordem de base se mantém
  // (Array.prototype.sort é estável).
  const fila: XSweepConta[] = base
    .map((c) => ({ ...c, motivo: motivoDe(c.handle) }))
    .sort(
      (a, b) => PESO_DO_MOTIVO[a.motivo] - PESO_DO_MOTIVO[b.motivo] || vez(a) - vez(b)
    );

  const contas: XSweepConta[] = [];
  const fora: XSweepConta[] = [];
  let doBanco = 0;
  for (const c of fila) {
    const cabeNaCota = c.origem !== "banco" || doBanco < cotaDoBanco;
    if (contas.length < teto && cabeNaCota) {
      contas.push(c);
      if (c.origem === "banco") doBanco++;
    } else {
      fora.push(c);
    }
  }
  return { contas, fora };
}

/**
 * Fase 14 (1b) — contas QUENTES do dono: autores (sem @) de candidato do X
 * inserido nos últimos 7 dias, lidos de viral_candidates.
 *
 * Só conta candidato que NÃO foi dispensado. Hoje só é gravado em
 * viral_candidates o que o juiz aprovou; quando a varredura passar a gravar
 * também o reprovado (como 'dismissed', item 1d), o autor de post reprovado
 * não pode virar "quente" — senão toda conta que posta vídeo seria quente e o
 * rodízio não escolheria nada.
 *
 * Revisão do 1b — o EXPIRADO conta. O teto de 30 'new' vivos dispensa o
 * candidato mais antigo com fail_reason 'expirado' (EXPIRED_FAIL_REASON):
 * o juiz aprovou, só não deu tempo de usar. Sem esta exceção o autor deixava
 * de ser quente antes dos 7 dias, justamente quando a fila está cheia.
 *
 * Fase 14 (1c) — A CONTA LIDA TAMBÉM ESQUENTA. `author` é o autor ORIGINAL do
 * post: conta que rende por repost (curadoria como a de @_akhaliq) nunca
 * aparecia aqui com o próprio handle. A conta LIDA agora viaja no candidato e
 * é gravada com os sinais dele (viral_candidate_signals.source_handle); o
 * candidato que a tem gravada a traz para a lista.
 * O autor CONTINUA contando: quando o mesmo post aparece em duas páginas da
 * varredura, a conta lida gravada é só a da primeira página — o autor que
 * postou o vídeo segue sendo uma conta que rende. Candidato sem sinais
 * gravados (anterior à tabela, colado no painel, achado pela ponte) vale pelo
 * autor, como antes. O efeito é só na ordem de leitura.
 *
 * Lê SÓ as linhas do `userId` informado (o dono do radar): candidato de
 * outra conta nunca esquenta nada, e os sinais são pedidos só pelos ids
 * dessas linhas. Tabela existente, lida por coluna explícita; banco de dados
 * fora do ar → lista vazia com aviso, e o rodízio segue sem as quentes. A
 * tabela de sinais é nova e tem o próprio try/catch (loadSignals): sem ela,
 * ou com RADAR_SIGNALS=off, a lista sai só dos autores, como antes do 1c.
 * Import do db LAZY (padrão de media-usage.ts). Nunca lança.
 */
export async function loadHotXAuthors(
  userId: string,
  nowMs: number = Date.now()
): Promise<string[]> {
  try {
    const { db } = await import("../db/client.js");
    const { viralCandidates } = await import("../db/schema.js");
    const desde = new Date(nowMs - X_HOT_WINDOW_DAYS * 86_400_000);
    const rows = await db
      .select({ id: viralCandidates.id, author: viralCandidates.author })
      .from(viralCandidates)
      .where(
        and(
          eq(viralCandidates.userId, userId),
          inArray(viralCandidates.sourcePlatform, ["x", "x-text"]),
          or(
            ne(viralCandidates.status, "dismissed"),
            eq(viralCandidates.failReason, EXPIRED_FAIL_REASON)
          ),
          gte(viralCandidates.discoveredAt, desde)
        )
      );
    // Fase 14 (1c) — a conta LIDA de cada candidato (nunca lança: sem a tabela
    // de sinais devolve vazio, e ficam só os autores).
    const sinais = await loadSignals(rows.map((r) => r.id));
    return contasDistintas(
      rows.flatMap((r) => [
        sinais.get(r.id)?.sourceHandle ?? "",
        r.author ?? "",
      ]),
      new Set<string>()
    );
  } catch (err) {
    console.warn(
      "[x-watchlist] contas quentes: leitura de viral_candidates falhou — " +
        `rodízio segue sem elas (${err instanceof Error ? err.message : String(err)})`
    );
    return [];
  }
}

/**
 * Revisão do 1b — orçamento da varredura de RODÍZIO: o menor dos orçamentos
 * LIGADOS (0 = desligado) entre o geral e o do rodízio; 0 quando nenhum está
 * ligado (sem teto e sem 2ª passada).
 */
function orcamentoDoRodizio(): number {
  const ligados = [
    envInt("VIRAL_X_SWEEP_BUDGET_MS", X_SWEEP_BUDGET_MS_DEFAULT),
    envInt("VIRAL_X_ROTATION_BUDGET_MS", X_ROTATION_BUDGET_MS_DEFAULT),
  ].filter((ms) => ms > 0);
  return ligados.length > 0 ? Math.min(...ligados) : 0;
}

/**
 * Revisão do 1b — cota do banco quando o chamador não diz: a env
 * VIRAL_X_BANK_PER_SWEEP, e ZERO com X_TRENDS_ONLY=off.
 *
 * Conta do banco não é autor confiável: quem exige o sinal forte de IA do
 * post dela é o filtro do X_TRENDS_ONLY (isXTrendCandidate). Com o
 * kill-switch do M-239 desligado ("volta ao comportamento anterior") esse
 * filtro não roda, e o vídeo, o texto e o repost de conta em teste iriam
 * direto ao juiz e à fila do dono. Desligado o regime, desliga o banco junto:
 * o rollback continua sendo uma flag só.
 *
 * A env é lida pelo nome (o mesmo de X_TRENDS_ONLY_ENV): x-trends-only.ts
 * importa este módulo, então o import no sentido contrário fecharia um ciclo.
 */
function cotaPadraoDoBanco(): number {
  if (!envFlag("X_TRENDS_ONLY", true)) return 0;
  return envInt("VIRAL_X_BANK_PER_SWEEP", X_BANK_PER_SWEEP_DEFAULT);
}

/** Opções da varredura da watchlist. As da leitura compassada passam direto. */
export interface ReadXWatchlistOptions extends FxPacedReadOptions {
  /** Sementes (default DEFAULT_X_WATCHLIST). */
  sementes?: readonly string[];
  /** Banco de contas (default X_WATCHLIST_BANCO). */
  banco?: readonly string[];
  /** Relógio da leitura: idade dos posts, janela das quentes e semente do rodízio. */
  nowMs?: number;
  /**
   * É a 1ª varredura do dia? true (default) = lê todas. false = quentes +
   * rodízio do resto, com o orçamento do rodízio. Quem sabe a resposta é
   * runXWatchlistSweep, pela memória das varreduras.
   */
  completa?: boolean;
  /**
   * Dono do radar. Com ele, na varredura de rodízio, as contas quentes saem
   * de viral_candidates (loadHotXAuthors). Sem ele, não há quentes.
   */
  userId?: string | null;
  /** Contas quentes já resolvidas — dispensa a leitura do banco de dados. */
  quentes?: readonly string[];
  /** `leitura.pendentes` da varredura anterior: entram primeiro nesta, nessa ordem. */
  pendentes?: readonly string[];
  /** Semente do rodízio (default: rotationWindowIndex do relógio da leitura). */
  seed?: number;
  /** Default: env VIRAL_X_MAX_ACCOUNTS_PER_SWEEP. */
  maxContas?: number;
  /** Default: env VIRAL_X_BANK_PER_SWEEP (0 com X_TRENDS_ONLY=off — cotaPadraoDoBanco). */
  bancoPorVarredura?: number;
  /**
   * Orçamento da leitura. Default: env VIRAL_X_SWEEP_BUDGET_MS; na varredura
   * de rodízio, o menor entre ela e VIRAL_X_ROTATION_BUDGET_MS.
   */
  budgetMs?: number;
}

/** A leitura de UMA conta numa varredura. */
export interface XWatchlistContaLida extends XSweepConta {
  lida: boolean;
  /** Endpoint que entregou a página; null se não foi lida. */
  endpoint: FxEndpoint | null;
  /** Passada em que foi lida; null se não foi lida. */
  passada: 1 | 2 | null;
  tentativas: number;
  /** Motivo da falha; null quando lida. */
  erro: string | null;
  /** Candidatos que a página rendeu. */
  candidatos: number;
}

/** A leitura de uma varredura, conta a conta. */
export interface XWatchlistLeitura {
  /** Uma linha por conta planejada, na ordem em que foi lida. */
  contas: XWatchlistContaLida[];
  /**
   * Contas que seguem devendo leitura, JÁ na ordem de prioridade da varredura
   * seguinte (devolva em `pendentes`): primeiro quem espera há mais tempo — a
   * pendente de antes que nem entrou nesta varredura e a conta que ficou sem
   * tentativa porque o orçamento acabou —, por último quem foi tentada e
   * falhou nas duas passadas. Assim a conta que acabou de falhar não passa na
   * frente de quem ainda nem foi tentada.
   */
  pendentes: string[];
  /** Contas da lista que ficaram fora desta varredura (cota do banco ou teto). */
  fora: string[];
  resumo: FxReadSummary;
  completa: boolean;
  seed: number;
  candidatos: number;
  duracaoMs: number;
}

export interface XWatchlistRead {
  candidatos: RadarCandidate[];
  leitura: XWatchlistLeitura;
}

/**
 * Fase 14 (1b) — A VARREDURA DA WATCHLIST: monta o plano (sementes + banco, em
 * rodízio), lê as contas com o leitor resiliente e devolve os candidatos MAIS
 * a leitura conta a conta. Falha POR CONTA é isolada; TODAS falhando gera o
 * log destacado de "fxtwitter possivelmente quebrado". Nunca lança.
 *
 * O LOG FINAL diz quantas contas foram lidas na 1ª passada, quantas a 2ª
 * recuperou e por qual endpoint — é a medição que faltava para saber qual
 * endpoint acerta mais do datacenter.
 *
 * ESCOPO: só é alcançável pelas tasks do dono do radar (o contrato estático em
 * x-watchlist.test.ts reprova qualquer outro caminho). Não recebe conta de
 * cliente; `userId` serve só para ler as contas quentes do próprio dono.
 *
 * Com VIRAL_X_READ_MODE=statuses e VIRAL_X_SWEEP_BUDGET_MS,
 * VIRAL_X_MAX_ACCOUNTS_PER_SWEEP e VIRAL_X_BANK_PER_SWEEP em 0, a varredura
 * COMPLETA lê as sementes na ordem da lista, uma passada, como antes da Fase
 * 14 (1b). (Em produção a de rodízio só acontece com a memória ligada: quem
 * decide o tipo é runXWatchlistSweep.)
 */
export async function readXWatchlist(
  opts: ReadXWatchlistOptions = {}
): Promise<XWatchlistRead> {
  const relogio = opts.agora ?? Date.now;
  const inicio = relogio();
  const nowMs = opts.nowMs ?? Date.now();
  const completa = opts.completa ?? true;
  const seed = opts.seed ?? rotationWindowIndex(new Date(nowMs));
  // As quentes só mudam a ordem do rodízio: a varredura completa lê todas e
  // nem consulta o banco de dados.
  const quentes =
    opts.quentes ??
    (!completa && opts.userId ? await loadHotXAuthors(opts.userId, nowMs) : []);

  const plano = planXWatchlistSweep({
    sementes: opts.sementes ?? DEFAULT_X_WATCHLIST,
    banco: opts.banco ?? X_WATCHLIST_BANCO,
    completa,
    quentes,
    pendentes: opts.pendentes,
    seed,
    maxContas:
      opts.maxContas ??
      envInt("VIRAL_X_MAX_ACCOUNTS_PER_SWEEP", X_MAX_ACCOUNTS_PER_SWEEP_DEFAULT),
    bancoPorVarredura: opts.bancoPorVarredura ?? cotaPadraoDoBanco(),
  });

  // Orçamento: o da completa é o geral (quem lê a env é o leitor compassado);
  // o do rodízio é o menor entre o geral e o próprio.
  const opcoesDaLeitura: FxPacedReadOptions =
    completa || opts.budgetMs !== undefined
      ? opts
      : { ...opts, budgetMs: orcamentoDoRodizio() };
  const lidas = await fetchFxTimelinesPaced(
    plano.contas.map((c) => c.handle),
    opcoesDaLeitura
  );
  // Plano e leitura casam pelo HANDLE, não pela posição: as duas listas passam
  // pela mesma limpeza (limparHandle), mas a posição não pode ser o que as une.
  const porConta = new Map(lidas.map((r) => [chaveDaConta(r.handle), r]));

  const candidatos: RadarCandidate[] = [];
  const contas: XWatchlistContaLida[] = [];
  plano.contas.forEach((conta) => {
    const r = porConta.get(chaveDaConta(conta.handle));
    const daConta = r?.json ? mapFxTimeline(r.json, r.handle, { nowMs }) : [];
    candidatos.push(...daConta);
    if (!r?.json) {
      console.warn(
        `[x-watchlist] @${conta.handle} ${r?.erro ?? "sem resposta"} ` +
          `(${r?.tentativas ?? 0} tentativas) — sem leitura nesta varredura`
      );
    }
    contas.push({
      ...conta,
      lida: Boolean(r?.json),
      endpoint: r?.endpoint ?? null,
      passada: r?.passada ?? null,
      tentativas: r?.tentativas ?? 0,
      erro: r?.json ? null : (r?.erro ?? "sem resposta"),
      candidatos: daConta.length,
    });
  });

  const resumo = summarizeFxReads(lidas);
  const duracaoMs = Math.max(0, relogio() - inicio);
  const doBanco = plano.contas.filter((c) => c.origem === "banco").length;
  const naFrente = plano.contas.filter((c) => c.motivo === "pendente").length;
  console.log(
    `[x-watchlist] varredura ${completa ? "completa" : "de rodízio"} ` +
      `(${plano.contas.length - doBanco} sementes + ${doBanco} do banco` +
      `${plano.fora.length > 0 ? `, ${plano.fora.length} fora` : ""}` +
      `${naFrente > 0 ? `, pendentes na frente: ${naFrente}` : ""}): ` +
      `${formatFxReadSummary(resumo)}; ${candidatos.length} candidatos ` +
      `em ${Math.round(duracaoMs / 1000)} s`
  );
  if (contas.length > 0 && resumo.semLeitura >= contas.length) {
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

  // Quem segue devendo leitura, na ordem em que entra na varredura seguinte.
  // 1º — já era pendente e nem entrou nesta varredura (teto, cota do banco ou
  // metade das vagas): mantém a vez que tinha na fila.
  const foraDoPlano = new Map(plano.fora.map((c) => [chaveDaConta(c.handle), c.handle]));
  const aindaNaFila: string[] = [];
  for (const raw of opts.pendentes ?? []) {
    const handle = foraDoPlano.get(chaveDaConta(raw));
    if (handle !== undefined && !aindaNaFila.includes(handle)) aindaNaFila.push(handle);
  }
  const naoLidas = contas.filter((c) => !c.lida);
  const pendentes = [
    ...aindaNaFila,
    // 2º — planejada e sem tentativa: o orçamento acabou antes da vez dela.
    ...naoLidas.filter((c) => c.tentativas === 0).map((c) => c.handle),
    // 3º — tentada e sem leitura nas duas passadas.
    ...naoLidas.filter((c) => c.tentativas > 0).map((c) => c.handle),
  ];

  return {
    candidatos,
    leitura: {
      contas,
      pendentes,
      fora: plano.fora.map((c) => c.handle),
      resumo,
      completa,
      seed,
      candidatos: candidatos.length,
      duracaoMs,
    },
  };
}

// ============================================================
// Fase 14 (1b, revisão) — MEMÓRIA ENTRE VARREDURAS
// ============================================================

/** Por quanto tempo a leitura de uma varredura vale de memória para as seguintes. */
export const X_SWEEP_MEMORY_HOURS = 48;

/** O que uma varredura precisa saber das anteriores. */
export interface XSweepState {
  /**
   * Contas que a varredura mais recente deixou sem leitura, na ordem de
   * prioridade (`leitura.pendentes` dela): entram primeiro nesta.
   */
  pendentes: string[];
  /** A varredura COMPLETA de hoje (dia de Brasília) já rodou? */
  completaHoje: boolean;
  /** Varreduras já feitas hoje: é o índice desta rodada, que desloca a semente. */
  rodadasHoje: number;
}

/** Meia-noite de Brasília (UTC−3, sem horário de verão) do dia de `nowMs`, em ms. */
function inicioDoDiaBrtMs(nowMs: number): number {
  const BRT_MS = 3 * 3_600_000;
  return Math.floor((nowMs - BRT_MS) / 86_400_000) * 86_400_000 + BRT_MS;
}

/** `pending` da linha (JSON de handles) → lista limpa; qualquer outra coisa → vazia. */
function lerPendentes(raw: unknown): string[] {
  try {
    const lista: unknown = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(lista)) return [];
    return lista.map(limparHandle).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Revisão do 1b — lê a MEMÓRIA das varreduras do dono (tabela
 * x_watchlist_sweeps, as linhas das últimas 48 h): as pendentes da mais
 * recente, se a completa de hoje já rodou e quantas rodadas o dia já teve.
 *
 * "Hoje" é o dia de Brasília. A completa conta mesmo que não tenha lido conta
 * nenhuma (fxtwitter fora do ar): repetir a completa a cada varredura numa
 * pane que dura dias custaria 300 s por rodada para não achar nada. As contas
 * que ela não leu voltam como pendentes e entram na frente das de rodízio.
 *
 * Lê SÓ as linhas do `userId` informado. Tabela nova, sempre em try/catch:
 * sem ela (migration não aplicada) ou com o banco de dados fora do ar devolve
 * null, com aviso — e a varredura segue completa e sem pendentes, como antes
 * (Fase 14, 1d: na hora extra do cron, de rodízio — ver completaSemMemoria).
 * Import do db LAZY. Nunca lança.
 */
export async function loadXSweepState(
  userId: string,
  nowMs: number = Date.now()
): Promise<XSweepState | null> {
  try {
    const { db } = await import("../db/client.js");
    const { xWatchlistSweeps } = await import("../db/schema.js");
    const desde = new Date(nowMs - X_SWEEP_MEMORY_HOURS * 3_600_000);
    const rows = await db
      .select({
        ranAt: xWatchlistSweeps.ranAt,
        fullSweep: xWatchlistSweeps.fullSweep,
        pending: xWatchlistSweeps.pending,
      })
      .from(xWatchlistSweeps)
      .where(
        and(eq(xWatchlistSweeps.userId, userId), gte(xWatchlistSweeps.ranAt, desde))
      );
    // A mais recente primeiro (a consulta não ordena: são poucas linhas).
    const linhas = rows
      .map((r) => ({ ...r, ms: new Date(r.ranAt).getTime() }))
      .filter((r) => Number.isFinite(r.ms))
      .sort((a, b) => b.ms - a.ms);
    const inicioDoDia = inicioDoDiaBrtMs(nowMs);
    const deHoje = linhas.filter((r) => r.ms >= inicioDoDia);
    return {
      pendentes: lerPendentes(linhas[0]?.pending),
      completaHoje: deHoje.some((r) => r.fullSweep === true),
      rodadasHoje: deHoje.length,
    };
  } catch (err) {
    console.warn(
      "[x-watchlist] memória da varredura: leitura de x_watchlist_sweeps falhou — " +
        "varredura sem pendentes (completa como antes; de rodízio na hora extra do cron) " +
        `(${err instanceof Error ? err.message : String(err)})`
    );
    return null;
  }
}

/**
 * Revisão do 1b — grava a leitura de uma varredura (uma linha em
 * x_watchlist_sweeps). É a memória da varredura seguinte e, de quebra, a
 * medição que o log já trazia, agora consultável: duração real, contas lidas
 * e o resumo por passada e por endpoint. Tabela nova, em try/catch: falha na
 * gravação só gera aviso. Nunca lança.
 */
export async function recordXSweep(
  userId: string,
  leitura: XWatchlistLeitura,
  nowMs: number = Date.now()
): Promise<void> {
  try {
    const { db } = await import("../db/client.js");
    const { xWatchlistSweeps } = await import("../db/schema.js");
    await db.insert(xWatchlistSweeps).values({
      userId,
      ranAt: new Date(nowMs),
      fullSweep: leitura.completa,
      seed: leitura.seed,
      accounts: leitura.contas.length,
      accountsRead: leitura.resumo.lidasNa1a + leitura.resumo.recuperadasNa2a,
      candidates: leitura.candidatos,
      durationMs: Math.round(leitura.duracaoMs),
      summary: formatFxReadSummary(leitura.resumo),
      pending: JSON.stringify(leitura.pendentes),
    });
  } catch (err) {
    console.warn(
      "[x-watchlist] memória da varredura: gravação em x_watchlist_sweeps falhou — " +
        "a próxima varredura não saberá desta " +
        `(${err instanceof Error ? err.message : String(err)})`
    );
  }
}

/** Opções da varredura com memória. As de readXWatchlist passam direto. */
export interface RunXWatchlistSweepOptions extends ReadXWatchlistOptions {
  /** Dono do radar: de quem é a memória das varreduras e as contas quentes. */
  userId: string;
  /** Deslocamento da semente do rodízio (a guarda passa 1 — M-213). */
  seedOffset?: number;
  /**
   * Fase 14 (1d) — o tipo da varredura quando NÃO HÁ MEMÓRIA (tabela ausente,
   * banco de dados fora do ar ou VIRAL_X_SWEEP_MEMORY=off) e o chamador não
   * forçou `completa`. true (default) = completa, a casca de antes. false = de
   * rodízio: é o que a descoberta passa nas horas extras do cron — sem isto,
   * sem a memória, as 6 varreduras do dia seriam TODAS completas (até 300 s
   * cada, e a pauta de comentários disparada 6 vezes). Com a memória de pé a
   * opção não age: quem decide é ela.
   */
  completaSemMemoria?: boolean;
}

/**
 * Revisão do 1b — A VARREDURA QUE A TASK CHAMA: readXWatchlist com MEMÓRIA.
 *
 *   1. lê a memória do dono (loadXSweepState);
 *   2. decide o tipo: COMPLETA quando a completa de hoje ainda não rodou (é a
 *      1ª varredura do dia de Brasília), de RODÍZIO nas demais — pendentes,
 *      quentes e rodízio do resto, dentro do orçamento do rodízio.
 *      `completa: true` força a completa (o "Vasculhar agora" do painel: o
 *      dono pediu, lê todas);
 *   3. devolve à leitura as pendentes da varredura anterior — quem ficou sem
 *      tentativa ou falhou volta para a FRENTE, em vez de ficar sempre o mesmo
 *      fim de fila sem leitura;
 *   4. desloca a semente pela rodada do dia: duas varreduras na mesma janela
 *      de 6 h (12:30 e 16:30 UTC, por exemplo) não sorteiam o mesmo rodízio;
 *   5. grava a leitura (recordXSweep) para a seguinte.
 *
 * SEM MEMÓRIA — tabela ausente, banco de dados fora do ar ou
 * VIRAL_X_SWEEP_MEMORY=off — é a casca de antes: varredura completa, sem
 * pendentes. Fase 14 (1d): com `completaSemMemoria: false` (as horas extras
 * do cron), sem memória ela é de rodízio — a completa fica só na rodada
 * principal —, sorteada pela hora (revisão do 1d: sem a rodada do dia, duas
 * horas extras na mesma janela de 6 h liam as mesmas contas). Nunca lança.
 */
export async function runXWatchlistSweep(
  opts: RunXWatchlistSweepOptions
): Promise<XWatchlistRead> {
  const nowMs = opts.nowMs ?? Date.now();
  const sementeDaJanela =
    rotationWindowIndex(new Date(nowMs)) + (opts.seedOffset ?? 0);
  // Fase 14 (1d) — o tipo da varredura quando a memória não responde.
  const completaSemMemoria = opts.completaSemMemoria ?? true;
  // Revisão do 1d — a semente SEM MEMÓRIA. Sem ela não há a rodada do dia
  // para deslocar a semente, e as horas extras 12:30 e 16:30 UTC (e 19:30 e
  // 22:30) caem na MESMA janela de 6 h: sorteavam o mesmo rodízio e, com o
  // orçamento de 150 s (metade das contas, do datacenter), reliam as mesmas
  // contas. A varredura de RODÍZIO sem memória sorteia pela HORA; a completa
  // lê a lista na ordem e segue com a semente da janela, como antes.
  const sementeSemMemoria = (completa: boolean) =>
    completa
      ? sementeDaJanela
      : Math.floor(nowMs / 3_600_000) + (opts.seedOffset ?? 0);

  if (!envFlag("VIRAL_X_SWEEP_MEMORY", true)) {
    const completa = opts.completa ?? completaSemMemoria;
    return readXWatchlist({
      ...opts,
      nowMs,
      completa,
      seed: opts.seed ?? sementeSemMemoria(completa),
    });
  }

  const memoria = await loadXSweepState(opts.userId, nowMs);
  const completa =
    opts.completa ?? (memoria ? !memoria.completaHoje : completaSemMemoria);
  const lido = await readXWatchlist({
    ...opts,
    nowMs,
    completa,
    pendentes: opts.pendentes ?? memoria?.pendentes ?? [],
    seed:
      opts.seed ??
      (memoria ? sementeDaJanela + memoria.rodadasHoje : sementeSemMemoria(completa)),
  });
  await recordXSweep(opts.userId, lido.leitura, nowMs);
  return lido;
}

/**
 * Busca os posts recentes das contas da watchlist via fxtwitter. Nunca lança.
 *
 * Fase 14 (1b) — CASCA de readXWatchlist: `handles` são as sementes de uma
 * varredura COMPLETA (o banco entra pela flag), e volta só a lista de
 * candidatos. NÃO tem memória: a varredura de produção
 * (discover-viral-clips) chama runXWatchlistSweep, que carrega as pendentes
 * e faz o rodízio. Quem só precisa da leitura conta a conta chama
 * readXWatchlist.
 */
export async function fetchXWatchlistCandidates(
  handles: string[],
  nowMs: number = Date.now()
): Promise<RadarCandidate[]> {
  return (await readXWatchlist({ sementes: handles, nowMs })).candidatos;
}
