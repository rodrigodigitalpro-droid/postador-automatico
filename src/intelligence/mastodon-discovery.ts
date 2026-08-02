// src/intelligence/mastodon-discovery.ts
//
// M-195 — DESCOBERTA PELO MASTODON: trends públicos sem auth.
//
// CONTEXTO (mandato do fundador 02/08/2026): sem fontes fixas; relevância +
// frescor + engajamento decidem, independente da origem. O M-194 já tirou a
// FONTE do critério de ranking — este módulo AMPLIA o cardápio além da
// watchlist fixa de 14 contas do X.
//
// POR QUE MASTODON:
//   - GET /api/v1/trends/statuses é público, sem auth, sem chave.
//   - Cota: 300 req/5min por IP (margem folgada — 1 varredura usa 1 req).
//   - Entrega reblogs_count, favourites_count, created_at e media_attachments
//     com type "video" e URL direta — o formato que o motor já sabe consumir.
//   - É a única fonte gratuita confirmada que entrega VIDEO nativo (reel-ready,
//     conforme M-193), diferente do HackerNews (texto puro).
//
// AVISO EDITORIAL (para calibragem futura dos pisos):
//   A audiência de IA no Mastodon é MENOR e mais técnica que a do X.
//   O sinal serve como COMPLEMENTO das outras fontes; um post com 80 reblogs
//   aqui pode ter relevância equivalente a 5k views no X (nichos distintos).
//   Calibre MASTODON_MIN_ENGAGEMENT com parcimônia — não compare 1:1 com os
//   pisos do X (VIRAL_X_MIN_VIEWS / VIRAL_X_MIN_LIKES).
//
// CAMPOS CONFIRMADOS NA DOC OFICIAL (docs.joinmastodon.org):
//   Status: id (String), created_at (ISO 8601 String), content (HTML String),
//   in_reply_to_id (nullable String), reblogs_count (Integer),
//   favourites_count (Integer), replies_count (Integer),
//   url (nullable String URL), language (nullable String ISO 639-1),
//   account { acct (String), display_name (String), url (String) }.
//   MediaAttachment: type ("unknown"|"image"|"gifv"|"video"|"audio"),
//   url (nullable String — null se ainda processando), remote_url (nullable
//   String — null se attachment é local), preview_url (nullable String),
//   meta.original.duration (Float, presente em video — DENTRO de meta, não
//   campo direto).
//   Endpoint: GET /api/v1/trends/statuses?limit=<n>&offset=<n>
//   limit default=20, max=40. Ref: docs.joinmastodon.org/methods/trends/
//
// CAMPOS NÃO CONFIRMADOS / INCERTEZA DOCUMENTADA:
//   - meta.original.duration: confirmado pelo exemplo da doc de MediaAttachment
//     (docs.joinmastodon.org/entities/MediaAttachment/), mas o campo é ANINHADO
//     em meta.original — a implementação lê de forma defensiva. Se a instância
//     não popular o meta, a duração fica null e o candidato entra sem filtro de
//     duração (comportamento seguro: melhor aceitar um vídeo longo e o pipeline
//     descartar no ffprobe do que perder vídeos bons por metadado ausente).
//   - Ratelimit headers: a doc menciona "general rate limits" sem especificar
//     os headers de resposta — não implementamos backoff automático por header;
//     o timeout + isolamento por fetch são a defesa.
//
// SEGURANÇA:
//   - Anti-SSRF: URL de mídia só de domínios da própria instância Mastodon
//     (MASTODON_MEDIA_HOSTS). Default cobre CDN do mastodon.social; instâncias
//     alternativas via MASTODON_INSTANCE_URL terão host diferente — a
//     allowlist expande automaticamente a partir da env.
//   - Conteúdo HTML no campo `content` é limpo com stripHtml() — sem lib nova,
//     só regex pontual (ver função abaixo e comentário sobre segurança).
//   - Timeout em todo fetch externo (AbortSignal.timeout) — padrão da casa.
//
// GRACEFUL DEGRADATION:
//   - fetchMastodonTrendCandidates() nunca lança. Qualquer erro vira log
//     legível e devolve []. A varredura segue com as outras fontes.

import type { RadarCandidate } from "./viral-radar.js";

// ---------------------------------------------------------------------------
// Constantes configuráveis por env
// ---------------------------------------------------------------------------

/**
 * Instância Mastodon de onde buscar os trends (sem barra no fim).
 * Env MASTODON_INSTANCE_URL sobrepõe. Qualquer instância com API pública
 * compatível com Mastodon v3.5+ funciona (mesma rota /api/v1/trends/statuses).
 */
export const DEFAULT_MASTODON_INSTANCE = "https://mastodon.social";

/**
 * Número de posts a buscar na chamada (max 40 pela API oficial).
 * Env MASTODON_TRENDS_LIMIT sobrepõe.
 */
export const DEFAULT_MASTODON_LIMIT = 40;

/**
 * Janela de frescor em horas. Post mais velho que isso é descartado.
 * O Mastodon rotaciona trends em ~24h; posts de há 48h na janela captura
 * qualquer trending que entrou durante a noite sem ser varrido.
 */
export const MASTODON_WINDOW_HOURS = 48;

/**
 * Engajamento mínimo: reblogs + favourites. Default conservador porque a
 * audiência de IA do Mastodon é menor que a do X (ver aviso editorial acima).
 * Env MASTODON_MIN_ENGAGEMENT sobrepõe.
 */
export const DEFAULT_MASTODON_MIN_ENGAGEMENT = 20;

// ---------------------------------------------------------------------------
// Tipos internos (shape mínimo do que a API retorna — só o que usamos)
// ---------------------------------------------------------------------------

/** MediaAttachment conforme docs.joinmastodon.org/entities/MediaAttachment/ */
interface MastodonMediaAttachment {
  id?: string;
  type?: "unknown" | "image" | "gifv" | "video" | "audio" | string;
  /** Null se o arquivo ainda está sendo processado (doc oficial). */
  url?: string | null;
  /** Null se o attachment é local (doc oficial). */
  remote_url?: string | null;
  preview_url?: string | null;
  /** Duração (segundos) aninhada em meta.original.duration — não campo direto.
   * Confirmado pelo exemplo da doc de MediaAttachment; lemos de forma
   * defensiva porque instâncias podem não popular o meta. */
  meta?: {
    original?: { duration?: number | null } | null;
    small?: unknown;
    focus?: unknown;
  } | null;
}

/** Account conforme docs.joinmastodon.org/entities/Account/ */
interface MastodonAccount {
  /** "user@domain" em contas remotas, "user" em locais. */
  acct?: string;
  display_name?: string;
  url?: string;
}

/** Status conforme docs.joinmastodon.org/entities/Status/ */
interface MastodonStatus {
  id?: string;
  /** HTML-encoded — limpar com stripHtml() antes de usar. */
  content?: string;
  created_at?: string;
  /** Null se não é reply. */
  in_reply_to_id?: string | null;
  reblogs_count?: number;
  favourites_count?: number;
  replies_count?: number;
  url?: string | null;
  language?: string | null;
  account?: MastodonAccount;
  media_attachments?: MastodonMediaAttachment[];
}

// ---------------------------------------------------------------------------
// Funções puras de mapeamento (testáveis sem I/O)
// ---------------------------------------------------------------------------

/**
 * Remove tags HTML do campo `content` do Mastodon de forma segura e sem
 * dependência nova.
 *
 * O Mastodon serializa o toot como HTML (parágrafos em <p>, menções em <a>,
 * hashtags em <a class="hashtag">). A estratégia é:
 *   1. Expandir <br> e </p> em espaço para não colapsar palavras.
 *   2. Remover toda tag HTML restante.
 *   3. Normalizar espaço em branco.
 *   4. Decodificar entidades HTML básicas (&amp; &lt; &gt; &quot; &#39;).
 *
 * Segurança: esta função NÃO renderiza HTML — só extrai texto plano. O conteúdo
 * resultante vai pro prompt do Gemini (sem execução), nunca pra HTML/DOM.
 * Biblioteca de sanitização (DOMPurify/sanitize-html) seria overkill aqui;
 * o risco de XSS é zero porque o output é string de texto, não innerHTML.
 */
export function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Retorna o hostname de uma URL ou null em caso de URL inválida. PURA. */
function safeHostname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return null;
  }
}

/**
 * Constrói a allowlist de hostnames de mídia a partir da URL da instância.
 * O CDN do mastodon.social serve em files.mastodon.social — o padrão do
 * subdomínio "files." não é garantido em outras instâncias (cada uma tem
 * seu próprio CDN), por isso inclui o host base e qualquer subdomínio dele.
 *
 * ANTI-SSRF: URL de mídia com hostname fora desta lista é descartada.
 */
export function buildMediaHostAllowlist(instanceUrl: string): RegExp {
  const host = safeHostname(instanceUrl);
  if (!host) {
    // URL da instância inválida — allowlist conservadora: nada passa.
    // /(?!)/ nunca casa (asserção de olhar-à-frente negativo que sempre falha),
    // diferente de /^$/ que casaria com string vazia.
    return /(?!)/;
  }
  // Escapa pontos pra regex; aceita o host E qualquer subdomínio (CDN).
  const escaped = host.replace(/\./g, "\\.");
  return new RegExp(`(^|\\.)${escaped}$`, "i");
}

/** Opções do mapeamento — nowMs entra por parâmetro pra função ser PURA. */
export interface MapMastodonTrendsOptions {
  nowMs: number;
  instanceUrl?: string;
  windowHours?: number;
  minEngagement?: number;
}

/**
 * Mapeia o array de statuses do endpoint /api/v1/trends/statuses em
 * candidatos do radar. PURA e testável — sem I/O.
 *
 * Filtros (na ordem):
 *   1. Tem id e content.
 *   2. Não é reply (in_reply_to_id não-nulo).
 *   3. Está na janela de frescor (created_at).
 *   4. Engajamento mínimo (reblogs + favourites).
 *   5. Com vídeo (type "video" ou "gifv") de hostname permitido → "mastodon".
 *   6. Sem vídeo mas com texto suficiente → "mastodon-text".
 *
 * Nota sobre "gifv": o Mastodon representa GIFs animados como "gifv" (MP4
 * sem áudio). Para fins editoriais (reel = movimento), gifv conta como vídeo.
 *
 * Score = reblogs * 2 + favourites (reblog = amplificação ativa, vale mais).
 */
export function mapMastodonTrends(
  json: unknown,
  opts: MapMastodonTrendsOptions
): RadarCandidate[] {
  if (!Array.isArray(json)) return [];

  const windowMs = (opts.windowHours ?? MASTODON_WINDOW_HOURS) * 3_600_000;
  const minEngagement = opts.minEngagement ?? DEFAULT_MASTODON_MIN_ENGAGEMENT;
  const instanceUrl = opts.instanceUrl ?? DEFAULT_MASTODON_INSTANCE;
  const mediaAllowlist = buildMediaHostAllowlist(instanceUrl);

  const out: RadarCandidate[] = [];

  for (const raw of json) {
    const s = raw as MastodonStatus;

    // Campos obrigatórios.
    if (!s?.id || !s.content) continue;

    // Reply é conversa, não post de descoberta.
    if (s.in_reply_to_id) continue;

    // Frescor.
    const createdMs = s.created_at ? Date.parse(s.created_at) : 0;
    if (!createdMs || opts.nowMs - createdMs > windowMs) continue;

    // Engajamento mínimo.
    const reblogs = typeof s.reblogs_count === "number" ? s.reblogs_count : 0;
    const favs = typeof s.favourites_count === "number" ? s.favourites_count : 0;
    const engagement = reblogs + favs;
    if (engagement < minEngagement) continue;

    // Score composto: reblog vale 2× porque é amplificação ativa (o usuário
    // escolheu distribuir, não só curtir).
    const score = reblogs * 2 + favs;

    // Texto limpo (HTML → plain text).
    const text = stripHtml(s.content);

    // URL canônica do status (pode ser null na API — fallback para instância).
    const sourceUrl =
      s.url && /^https?:\/\//i.test(s.url)
        ? s.url
        : `${instanceUrl.replace(/\/$/, "")}/@${s.account?.acct ?? "unknown"}/${s.id}`;

    // Autor: preferimos acct (inclui domínio em contas remotas → "@user@domain").
    const author = s.account?.acct
      ? `@${s.account.acct}`
      : s.account?.display_name || null;

    // Procura o primeiro anexo de vídeo ou gifv com URL de domínio permitido.
    let videoUrl: string | null = null;
    let thumbnailUrl: string | null = null;

    const attachments = Array.isArray(s.media_attachments)
      ? s.media_attachments
      : [];

    for (const att of attachments) {
      const isVideo =
        att.type === "video" || att.type === "gifv";
      if (!isVideo) continue;

      // url pode ser null se ainda processando (doc oficial) — tenta remote_url.
      const rawUrl = att.url ?? att.remote_url ?? null;
      if (!rawUrl) continue;

      const host = safeHostname(rawUrl);
      if (!host || !mediaAllowlist.test(host)) {
        // URL de mídia fora do domínio da instância — anti-SSRF, descarta.
        console.warn(
          `[mastodon-discovery] M-195: vídeo fora do host permitido (${host}) — descartado (anti-SSRF)`
        );
        continue;
      }

      videoUrl = rawUrl;
      // Thumbnail: preview_url do mesmo anexo (pode ser null).
      if (att.preview_url) {
        const thumbHost = safeHostname(att.preview_url);
        if (thumbHost && mediaAllowlist.test(thumbHost)) {
          thumbnailUrl = att.preview_url;
        }
      }
      break; // usa o primeiro vídeo válido
    }

    if (videoUrl) {
      out.push({
        sourcePlatform: "mastodon" as RadarCandidate["sourcePlatform"],
        sourceUrl,
        videoUrl,
        audioUrl: null,
        title: text || null,
        author,
        score,
        thumbnailUrl,
        openDiscovery: true,
      });
      continue;
    }

    // Sem vídeo: candidato de texto. Exige texto mínimo (mesmo critério do
    // x-watchlist — sem texto que se sustente, não há o que transformar).
    const MIN_TEXT_CHARS = 50;
    if (!text || text.length < MIN_TEXT_CHARS) continue;

    // Primeira imagem do domínio permitido vira thumbnail do card.
    let imageThumb: string | null = null;
    for (const att of attachments) {
      if (att.type !== "image") continue;
      const rawUrl = att.url ?? att.preview_url ?? null;
      if (!rawUrl) continue;
      const host = safeHostname(rawUrl);
      if (host && mediaAllowlist.test(host)) {
        imageThumb = rawUrl;
        break;
      }
    }

    out.push({
      sourcePlatform: "mastodon-text" as RadarCandidate["sourcePlatform"],
      sourceUrl,
      videoUrl: null,
      audioUrl: null,
      title: text,
      author,
      score,
      thumbnailUrl: imageThumb,
      openDiscovery: true,
    });
  }

  return out;
}

// ---------------------------------------------------------------------------
// Fetcher com I/O (graceful degradation — nunca lança)
// ---------------------------------------------------------------------------

/**
 * Busca os status em alta do Mastodon via /api/v1/trends/statuses e os
 * mapeia em candidatos do radar.
 *
 * Graceful degradation: qualquer falha de rede ou HTTP vira log legível e
 * devolve [] — a varredura segue com as outras fontes sem interrupção.
 * Timeout de 15s (padrão da casa, alinhado ao x-watchlist).
 *
 * Configuração por env:
 *   MASTODON_INSTANCE_URL    — instância alvo (default: https://mastodon.social)
 *   MASTODON_TRENDS_LIMIT    — nº de posts a buscar, max 40 (default: 40)
 *   MASTODON_MIN_ENGAGEMENT  — reblogs + favs mínimo (default: 20)
 *   MASTODON_WINDOW_HOURS    — janela de frescor em horas (default: 48)
 */
export async function fetchMastodonTrendCandidates(opts: {
  nowMs?: number;
  instanceUrl?: string;
  limit?: number;
  minEngagement?: number;
  windowHours?: number;
} = {}): Promise<RadarCandidate[]> {
  const instanceUrl =
    opts.instanceUrl ??
    (process.env.MASTODON_INSTANCE_URL || DEFAULT_MASTODON_INSTANCE);
  const limit =
    opts.limit ??
    Number(process.env.MASTODON_TRENDS_LIMIT || DEFAULT_MASTODON_LIMIT);
  const minEngagement =
    opts.minEngagement ??
    Number(
      process.env.MASTODON_MIN_ENGAGEMENT || DEFAULT_MASTODON_MIN_ENGAGEMENT
    );
  const windowHours =
    opts.windowHours ??
    Number(process.env.MASTODON_WINDOW_HOURS || MASTODON_WINDOW_HOURS);
  const nowMs = opts.nowMs ?? Date.now();

  // Clamp: a API oficial rejeita limit > 40.
  const clampedLimit = Math.min(Math.max(1, limit), 40);

  const url = `${instanceUrl.replace(/\/$/, "")}/api/v1/trends/statuses?limit=${clampedLimit}`;

  try {
    const res = await fetch(url, {
      headers: {
        // User-Agent próprio (mesma doutrina do x-watchlist).
        "User-Agent": "PostadorAutomatico/1.0 (radar de virais; M-195)",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      console.warn(
        `[mastodon-discovery] M-195: ${instanceUrl} respondeu ${res.status} — fonte Mastodon zerada neste run`
      );
      return [];
    }

    const json: unknown = await res.json();

    return mapMastodonTrends(json, {
      nowMs,
      instanceUrl,
      windowHours,
      minEngagement,
    });
  } catch (err) {
    console.warn(
      `[mastodon-discovery] M-195: fetch falhou (${
        err instanceof Error ? err.message : String(err)
      }) — fonte Mastodon zerada neste run; varredura segue com as outras fontes`
    );
    return [];
  }
}
