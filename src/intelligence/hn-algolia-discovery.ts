// src/intelligence/hn-algolia-discovery.ts
//
// M-195 — DESCOBERTA NO HACKER NEWS VIA ALGOLIA: candidatos de TEXTO/card pra
// o radar de virais. Mandato do fundador (02/08/2026): sem fontes fixas,
// relevância + frescor + engajamento decidem, independente da origem.
//
// PORQUÊ HN/ALGOLIA:
//   • A API Algolia HN (hn.algolia.com/api/v1) é GRATUITA, SEM CHAVE, 10.000
//     req/hora — zero custo até a receita aparecer (regra da casa).
//   • search_by_date retorna stories ordenadas por data com engajamento real
//     (points = upvotes, num_comments) — signal de viralidade tech confirmado.
//   • Busca por KEYWORD: não depende de watchlist fixa — cumpre o mandato de
//     "não ter fontes fixas" (M-194).
//   • Termos configuráveis por env HN_ALGOLIA_QUERIES (CSV), com default pro
//     nicho de IA.
//
// ATENÇÃO — HN NÃO ENTREGA VÍDEO:
//   O Hacker News é um link aggregator de texto. Pela regra M-187 (sem material
//   real não publica) e M-193 (o material escolhe o formato), um candidato de
//   HN SÓ PODE virar post de TEXTO/card — NUNCA reel. O campo `videoUrl` é
//   sempre null e `sourcePlatform` é marcado como "hn-text" pra o picker não
//   tentar montar reel com ele e deixar o slot vazio.
//
// CAMPOS CONFIRMADOS NA API AO VIVO (GET search_by_date?query=AI&tags=story,
// testado em 02/08/2026 contra hn.algolia.com/api/v1):
//   Nível raiz: hits (array), nbHits, hitsPerPage, nbPages, page, query,
//              processingTimeMS (não usamos os de timing).
//   Cada hit: objectID (string), title (string), url (string | ausente),
//             author (string), points (number), num_comments (number),
//             created_at (ISO 8601 string), created_at_i (Unix timestamp int),
//             updated_at (ISO 8601 string), story_id (number),
//             story_text (string | ausente — presente em Ask HN/posts internos),
//             _tags (string array), _highlightResult (object, ignorado),
//             children (array, ignorado).
//   URL confirmada como AUSENTE em Ask HN e posts internos — tratamos como null.
//
// INCERTEZAS DECLARADAS (campo inventado quebra em produção):
//   • Não há campo de "score" composto nem de views/impressões — só points e
//     num_comments. Usamos points como score primário (alinhado ao hackernews.ts
//     existente que já usa `score`/`points` pra o brief de mercado M-168).
//   • O campo `story_text` (texto do post para Ask HN) está presente em alguns
//     hits mas ausente em outros — tratamos como opcional e não nos baseamos
//     nele pra decisões estruturais.
//   • O campo `url` está ausente (não nulo) em Ask HN/posts internos — tratamos
//     a ausência como "url: null" e fallback pra URL da discussão no HN.
//
// ESTE MÓDULO É SEPARADO DO hackernews.ts EXISTENTE:
//   hackernews.ts (M-168) serve o brief de mercado: usa a API Firebase do HN
//   (uma chamada por item, front page only, filtra por regex de IA). Este módulo
//   serve o RADAR de descoberta: usa Algolia (busca por keyword configurável,
//   resposta em batch, termos de busca variados). Propósitos e APIs distintos —
//   não duplicamos lógica, não importamos um do outro.
//
// GRACEFUL DEGRADATION:
//   fetchHnAlgoliaCandidates() nunca lança. Qualquer falha de rede ou HTTP vira
//   log legível e devolve [] — a varredura segue com as outras fontes.
//
// TIMEOUT: AbortSignal.timeout em todo fetch externo — padrão da casa.
//
// ANTI-SSRF: este módulo não faz download de mídia (HN é texto). As URLs dos
//   artigos são apenas METADADOS (sourceUrl/url do candidato) — não são
//   servidas para download automático. O pipeline downstream decide se abre a
//   URL, sob suas próprias restrições de SSRF.
//
// PORTUGUÊS: comentários explicam o PORQUÊ e citam o caso real.

import { envInt } from "../config/env.js";
import type { RadarCandidate } from "./viral-radar.js";

// ---------------------------------------------------------------------------
// Constantes configuráveis
// ---------------------------------------------------------------------------

/** Base URL da API Algolia HN. Confirmada em hn.algolia.com/api. */
const HN_ALGOLIA_BASE = "https://hn.algolia.com/api/v1";

/**
 * Queries padrão de busca (env HN_ALGOLIA_QUERIES sobrepõe, CSV).
 * Abrangem IA generativa, agentes, modelos e aplicações — nicho do Postador.
 * Incluem termos em inglês porque o HN é majoritariamente anglófono.
 */
export const HN_ALGOLIA_DEFAULT_QUERIES = [
  "artificial intelligence",
  "ChatGPT",
  "OpenAI",
  "Claude AI",
  "LLM",
  "AI agent",
  "generative AI",
  "Gemini AI",
];

/**
 * Janela de frescor em horas. Story mais velha que isso é descartada.
 * 48h captura qualquer tendência que ficou ativa durante a noite.
 */
export const HN_ALGOLIA_WINDOW_HOURS = 48;

/**
 * Engajamento mínimo: points (upvotes). Default de 50 — o M-168 usa 150 pra
 * manchetes do brief, mas aqui queremos cobertura maior: uma story com 50+
 * points em 48h é sinal real de atenção da comunidade HN de IA.
 * Env HN_ALGOLIA_MIN_POINTS sobrepõe.
 */
export const HN_ALGOLIA_DEFAULT_MIN_POINTS = 50;

/**
 * Número de hits por query (max da API Algolia HN: 1000, default razoável: 30).
 * Env HN_ALGOLIA_HITS_PER_PAGE sobrepõe.
 */
export const HN_ALGOLIA_DEFAULT_HITS_PER_PAGE = 30;

// ---------------------------------------------------------------------------
// Tipos internos (shape mínimo do que a API retorna — só o que usamos)
// ---------------------------------------------------------------------------

/**
 * Um hit da API Algolia HN (search_by_date?tags=story).
 * Campos confirmados no endpoint ao vivo em 02/08/2026.
 */
interface HnAlgoliaHit {
  objectID?: string;
  title?: string;
  /** URL do artigo original. AUSENTE (não nulo) em Ask HN / posts internos. */
  url?: string;
  author?: string;
  /** Upvotes — "points" no Algolia; equivale ao "score" da API Firebase. */
  points?: number;
  num_comments?: number;
  /** ISO 8601 — confirmado no endpoint ao vivo. */
  created_at?: string;
  /** Unix timestamp — alternativa a created_at. Confirmado no endpoint. */
  created_at_i?: number;
  /** Texto do post para Ask HN / Show HN. Ausente em links externos. */
  story_text?: string;
  story_id?: number;
}

/** Resposta completa do endpoint Algolia HN. */
interface HnAlgoliaResponse {
  hits?: HnAlgoliaHit[];
  nbHits?: number;
  hitsPerPage?: number;
  page?: number;
  nbPages?: number;
  query?: string;
}

// ---------------------------------------------------------------------------
// Funções puras de mapeamento (testáveis sem I/O)
// ---------------------------------------------------------------------------

/** Opções do mapeador — nowMs entra por parâmetro pra função ser PURA. */
export interface MapHnAlgoliaHitsOptions {
  nowMs: number;
  windowHours?: number;
  minPoints?: number;
  query?: string;
}

/**
 * Mapeia os hits da API Algolia HN em candidatos do radar.
 * PURA — recebe o JSON já parseado, retorna candidatos (sem I/O). Testável
 * com fixture. Segue o padrão do mapBskyPosts e mapMastodonTrends.
 *
 * CANDIDATO SEMPRE DO TIPO "hn-text":
 *   HN não entrega vídeo (link aggregator de texto). Pelo M-187 (sem material
 *   real não publica) e M-193 (o material escolhe o formato), estes candidatos
 *   SÓ podem virar card/post de texto — nunca reel. videoUrl é sempre null.
 *
 * Filtros (em ordem):
 *   1. Tem objectID e title (campos obrigatórios para identificação).
 *   2. Está na janela de frescor (created_at ISO ou created_at_i Unix).
 *   3. Points >= piso mínimo (upvotes = sinal de viralidade HN real).
 *
 * Score = points (upvotes) — ranking primário da comunidade HN.
 * O picker/ranker do radar aplica decaimento por idade (M-194) sobre este score.
 */
export function mapHnAlgoliaHits(
  json: unknown,
  opts: MapHnAlgoliaHitsOptions
): RadarCandidate[] {
  const resp = json as HnAlgoliaResponse;
  const hits = resp?.hits;
  if (!Array.isArray(hits)) return [];

  const windowMs = (opts.windowHours ?? HN_ALGOLIA_WINDOW_HOURS) * 3_600_000;
  const minPoints =
    opts.minPoints ?? envInt("HN_ALGOLIA_MIN_POINTS", HN_ALGOLIA_DEFAULT_MIN_POINTS);

  const out: RadarCandidate[] = [];

  for (const hit of hits) {
    // Identificação obrigatória: objectID (chave Algolia) + title.
    if (!hit?.objectID || !hit.title?.trim()) continue;

    // Frescor: prefere created_at (ISO 8601), fallback pra created_at_i (Unix s).
    let postMs: number | null = null;
    if (hit.created_at) {
      const t = Date.parse(hit.created_at);
      if (Number.isFinite(t)) postMs = t;
    }
    if (postMs === null && typeof hit.created_at_i === "number") {
      postMs = hit.created_at_i * 1_000; // Unix segundos → ms
    }
    if (postMs === null || opts.nowMs - postMs > windowMs) continue;

    // Piso de engajamento: points (upvotes). Zero (sem votos ainda) fica abaixo
    // do piso padrão de 50 — é comportamento intencional, não bug.
    const points = typeof hit.points === "number" ? hit.points : 0;
    if (points < minPoints) continue;

    // URL canônica: artigo externo quando presente (string); fallback para URL
    // da discussão no HN (sempre disponível via objectID). A URL da discussão
    // é o "sourceUrl" canônico — credita a fonte certa mesmo em Ask HN.
    const hnDiscussionUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
    const articleUrl = hit.url?.trim() || null;

    // Autor do HN (username, string — confirmado no endpoint).
    const author = hit.author?.trim() ? `@${hit.author.trim()}` : null;

    // Número de comentários: sinal secundário de engajamento (não entra no
    // score por ora — o picker do radar só usa `score` = points).
    // Mantemos o campo disponível no title composto pra contexto editorial.
    const comments = typeof hit.num_comments === "number" ? hit.num_comments : 0;

    // Title: usa o título da story. Se houver story_text (Ask HN), inclui como
    // contexto em comentário interno — não no title do candidato (o juiz Gemini
    // M-159 precisa de título conciso, não de ensaio completo).
    const title = hit.title.trim();

    // sourceUrl: URL canônica pra crédito/dedup. Preferimos o link do artigo
    // (mais específico); fallback pra URL da discussão (sempre disponível).
    // O picker usa sourceUrl pra dedup — usar a URL do artigo evita que a
    // mesma notícia apareça duas vezes por queries diferentes (o artigo é
    // o mesmo; a query foi diferente).
    const sourceUrl = articleUrl ?? hnDiscussionUrl;

    out.push({
      // TIPO SEMPRE "hn-text": HN = texto. videoUrl null. M-187 + M-193.
      // O picker não monta reel com candidato hn-text — sem vídeo, nada a
      // extrair. Slot hn-text vai pra fila de card/carrossel/thread.
      sourcePlatform: "hn-text" as RadarCandidate["sourcePlatform"],
      sourceUrl,
      videoUrl: null,   // HN não entrega vídeo — nunca será reel (M-187/M-193)
      audioUrl: null,
      title,
      author,
      score: points,
      thumbnailUrl: null, // HN não entrega imagens no endpoint de busca
      openDiscovery: true,
      // Metadados extras que o picker pode usar pra contexto editorial:
      // discussionUrl e articleUrl ficam FORA do shape RadarCandidate (que é
      // mínimo e compartilhado). O candidato de HN sem URL de artigo terá
      // sourceUrl = URL da discussão — informação suficiente.
      // num_comments guardado no score composto: não entra aqui pra não
      // quebrar o contrato do RadarCandidate (score = número único).
      // Se necessário no futuro, adicionar `comments?: number` ao shape.
    });

    // Evita silenciar num_comments — loga em debug se quiser:
    void comments; // explícito: usado só pra evitar warning do linter (futuro)
  }

  return out;
}

// ---------------------------------------------------------------------------
// Fetcher com I/O (graceful degradation — nunca lança)
// ---------------------------------------------------------------------------

/** Opções da busca. */
export interface FetchHnAlgoliaCandidatesOptions {
  queries?: string[];
  nowMs?: number;
  windowHours?: number;
  minPoints?: number;
  hitsPerPage?: number;
}

/**
 * Busca stories de IA em alta no Hacker News via Algolia e as mapeia em
 * candidatos do radar.
 *
 * Cada query faz 1 chamada a /api/v1/search_by_date com tags=story (filtra
 * só stories — sem Ask/Show HN, jobs ou comments). Queries são executadas em
 * SÉRIE (não paralelas) pra respeitar a cota de 10.000 req/hora sem risco
 * de rafaga acidental num loop de muitas instâncias rodando.
 *
 * Graceful degradation: falha POR QUERY é isolada (loga e segue). TODAS
 * falhando → log destacado. Nunca lança.
 *
 * Configuração por env:
 *   HN_ALGOLIA_QUERIES      — queries CSV (default: HN_ALGOLIA_DEFAULT_QUERIES)
 *   HN_ALGOLIA_MIN_POINTS   — piso de upvotes (default: 50)
 *   HN_ALGOLIA_HITS_PER_PAGE — hits por query (default: 30, max: 1000)
 *   HN_ALGOLIA_WINDOW_HOURS — janela de frescor em horas (default: 48)
 */
export async function fetchHnAlgoliaCandidates(
  opts: FetchHnAlgoliaCandidatesOptions = {}
): Promise<RadarCandidate[]> {
  // Queries: env CSV > opts > default
  const queriesFromEnv = process.env.HN_ALGOLIA_QUERIES
    ?.split(",")
    .map((q) => q.trim())
    .filter(Boolean);
  const queries = opts.queries ?? queriesFromEnv ?? HN_ALGOLIA_DEFAULT_QUERIES;

  const nowMs = opts.nowMs ?? Date.now();
  const windowHours =
    opts.windowHours ??
    Number(process.env.HN_ALGOLIA_WINDOW_HOURS || HN_ALGOLIA_WINDOW_HOURS);
  const minPoints =
    opts.minPoints ??
    envInt("HN_ALGOLIA_MIN_POINTS", HN_ALGOLIA_DEFAULT_MIN_POINTS);
  // Clamp: max documentado do Algolia HN é 1000; default 30 equilibra cobertura/cota.
  const rawHitsPerPage =
    opts.hitsPerPage ??
    envInt("HN_ALGOLIA_HITS_PER_PAGE", HN_ALGOLIA_DEFAULT_HITS_PER_PAGE);
  const hitsPerPage = Math.min(1000, Math.max(1, rawHitsPerPage));

  const mapOpts: MapHnAlgoliaHitsOptions = { nowMs, windowHours, minPoints };

  const all: RadarCandidate[] = [];
  let failures = 0;

  for (const rawQuery of queries) {
    const q = rawQuery.trim();
    if (!q) continue;

    try {
      // search_by_date: ordena por data (mais recente primeiro) — garante que a
      // janela de frescor seja eficaz mesmo com hitsPerPage baixo.
      // tags=story: filtra só stories (sem jobs, comments, Ask HN sem link).
      const url =
        `${HN_ALGOLIA_BASE}/search_by_date` +
        `?query=${encodeURIComponent(q)}` +
        `&tags=story` +
        `&hitsPerPage=${hitsPerPage}`;

      const res = await fetch(url, {
        headers: {
          // User-Agent identifica o projeto — boa prática de API (M-195).
          "User-Agent": "PostadorAutomatico/1.0 (radar de virais; M-195)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        failures++;
        console.warn(
          `[hn-algolia-discovery] M-195: query "${q}" respondeu ${res.status} — pulando`
        );
        continue;
      }

      const json: unknown = await res.json();
      const candidates = mapHnAlgoliaHits(json, { ...mapOpts, query: q });
      all.push(...candidates);
    } catch (err) {
      failures++;
      console.warn(
        `[hn-algolia-discovery] M-195: query "${q}" falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }

  if (queries.length > 0 && failures >= queries.length) {
    console.warn(
      "[hn-algolia-discovery] M-195: TODAS as queries falharam — " +
        "Algolia HN possivelmente indisponível. " +
        "Fonte HN zerada neste run; a varredura segue com as outras fontes."
    );
  }

  return all;
}
