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
import type { RadarCandidate } from "./viral-radar.js";
import { envInt } from "../config/env.js";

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

/** Shape mínimo de um tweet da timeline do fxtwitter (só o que usamos). */
interface FxTimelineTweet {
  id?: string;
  url?: string;
  text?: string;
  created_timestamp?: number;
  views?: number | null;
  likes?: number;
  replying_to?: string | null;
  author?: { screen_name?: string; name?: string };
  media?: {
    videos?: Array<{ url?: string; thumbnail_url?: string; duration?: number }>;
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

  const out: RadarCandidate[] = [];
  for (const t of results) {
    if (!t?.id) continue;
    // Reply é conversa, não post — nunca vira candidato.
    if (t.replying_to) continue;

    const createdMs = (t.created_timestamp ?? 0) * 1000;
    if (!createdMs || opts.nowMs - createdMs > windowMs) continue;

    const views = Number.isFinite(t.views) ? Number(t.views) : 0;
    const likes = Number.isFinite(t.likes) ? Number(t.likes) : 0;
    if (views < minViews && likes < minLikes) continue;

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

    // Vídeo do próprio post ou do citado (mesmo fallback do resolvedor).
    const rawVideo =
      t.media?.videos?.find((v) => Boolean(v.url)) ??
      t.quote?.media?.videos?.find((v) => Boolean(v.url));
    let videoUrl: string | null = null;
    if (rawVideo?.url) {
      try {
        if (TWIMG_RE.test(new URL(rawVideo.url).hostname)) {
          videoUrl = rawVideo.url;
        }
      } catch {
        videoUrl = null;
      }
    }

    // URL canônica do post: o campo url do fxtwitter aponta pro AUTOR REAL
    // (repost dedupa contra a mesma URL em qualquer conta da watchlist).
    const sourceUrl =
      t.url && /^https:\/\/(x|twitter)\.com\//i.test(t.url)
        ? t.url
        : `https://x.com/${handle}/status/${t.id}`;

    const author = t.author?.screen_name
      ? `@${t.author.screen_name}`
      : `@${handle}`;

    if (videoUrl) {
      const duration = rawVideo?.duration;
      if (
        typeof duration === "number" &&
        duration > X_WATCHLIST_MAX_VIDEO_SECONDS
      ) {
        continue; // vídeo longo demais pra reel de recontexto
      }
      out.push({
        sourcePlatform: "x",
        sourceUrl,
        videoUrl,
        audioUrl: null,
        title,
        author,
        score: views,
        thumbnailUrl: rawVideo?.thumbnail_url ?? null,
        openDiscovery: true,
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
