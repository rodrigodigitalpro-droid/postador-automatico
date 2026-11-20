// web/lib/caption-preview.ts
//
// M-133 #prévia-exata — composição da LEGENDA FINAL por rede, para o painel
// mostrar EXATAMENTE o que o publicador do motor vai mandar ("Ver como vai
// sair") antes de o fundador aprovar.
//
// FIDELIDADE ABSOLUTA: cada função aqui é um ESPELHO byte a byte da função
// canônica do MOTOR — se o espelho divergir, a prévia MENTE e o fundador
// aprova uma coisa e publica outra. Por isso:
//   1. cada função aponta o arquivo canônico ("mudam JUNTOS");
//   2. a suíte web/lib/caption-preview.test.ts trava o formato com os MESMOS
//      fixtures dos testes do motor.
// O web NÃO importa de src/ (convenção da casa) — daí o espelho, igual a
// web/lib/platforms.ts ↔ src/publish/platforms.ts e web/db/schema.ts ↔
// src/db/schema.ts.
//
// Tudo aqui é função PURA (sem I/O, sem banco) — a prévia é só LEITURA.

/** ESPELHO de src/generation/anti-slop-guard.ts (MAX_HASHTAGS_INSTAGRAM, M-233). */
export const MAX_HASHTAGS_INSTAGRAM = 5;

/** ESPELHO de anti-slop-guard.ts (getMaxHashtags) — env MAX_HASHTAGS, default 5. */
function getMaxHashtags(): number {
  const raw = Number.parseInt(
    (typeof process !== 'undefined' ? process.env.MAX_HASHTAGS : '') ?? '',
    10,
  );
  return Number.isFinite(raw) && raw >= 1 ? raw : MAX_HASHTAGS_INSTAGRAM;
}

/** Assinatura da conta (SIGNATURE_HASHTAG) — vazia no browser: aí corta pelas 5 primeiras. */
function signatureHashtag(): string {
  return ((typeof process !== 'undefined' ? process.env.SIGNATURE_HASHTAG : '') ?? '').trim();
}

/** ESPELHO de anti-slop-guard.ts (normalizeHashtag) — mudam JUNTOS. */
function normalizeHashtag(tag: string): string {
  return tag
    .replace(/^#/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** ESPELHO de anti-slop-guard.ts (capHashtags) — mudam JUNTOS. */
export function capHashtags(tags: string[], max: number, signature: string): string[] {
  const limit = Math.max(0, Math.floor(max));
  const sig = normalizeHashtag(signature);
  const sigIdx = sig ? tags.findIndex((t) => normalizeHashtag(t) === sig) : -1;
  if (sigIdx === -1 || limit === 0) return tags.slice(0, limit);
  const sigTag = tags[sigIdx];
  const others = tags.filter((t) => normalizeHashtag(t) !== sig);
  return [...others.slice(0, limit - 1), sigTag];
}

/** ESPELHO de anti-slop-guard.ts (INLINE_HASHTAG_RE) — mudam JUNTOS. */
const INLINE_HASHTAG_RE = /(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu;

/**
 * ESPELHO de anti-slop-guard.ts (capHashtagBlock) — mudam JUNTOS. M-233: corpo
 * + bloco somam no máximo 5 hashtags; o corpo nunca é reescrito.
 */
export function capHashtagBlock(caption: string, hashtags: string): string {
  const tokens = hashtags.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '';
  const inline = (caption.match(INLINE_HASHTAG_RE) ?? []).length;
  const budget = Math.max(0, getMaxHashtags() - inline);
  return capHashtags(tokens, budget, signatureHashtag()).join(' ');
}

/**
 * ESPELHO de src/orchestration/publish-approved-core.ts (buildFullCaption) —
 * mudam JUNTOS.
 *
 * Legenda final do INSTAGRAM (image/carousel/reel) e BASE do YouTube Shorts:
 * caption + "\n\n" + hashtags (quando há hashtags), com o teto de 5 hashtags
 * do M-233 (capHashtagBlock) — a prévia mostra o mesmo corte do publicado.
 */
export function buildFullCaption(
  caption: string | null,
  hashtags: string | null,
): string {
  const base = caption ?? '';
  const tags = capHashtagBlock(base, (hashtags ?? '').trim());
  return base + (tags ? '\n\n' + tags : '');
}

/**
 * ESPELHO de src/publish/threads-client.ts (fitThreadsText) — mudam JUNTOS.
 * Threads corta em 500 chars — trunca preservando palavras + reticências.
 */
export function fitThreadsText(text: string, max = 500): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max - 1).trimEnd()}…`;
}

/**
 * ESPELHO de src/publish/threads-client.ts (buildThreadsCaption) — mudam
 * JUNTOS.
 *
 * Legenda final do THREADS (todo formato: text/image/carousel/reel) —
 * text-first, ENXUTA: HOOK (1º parágrafo) + CTA (último parágrafo, se
 * distinto), SEM o miolo que duplica os slides e SEM o bloco de hashtags do
 * IG. PRESERVA links reais da legenda. Teto de 500 chars (fitThreadsText).
 */
export function buildThreadsCaption(
  caption: string | null,
  hashtags: string | null,
): string {
  const raw = (caption ?? '').trim();
  if (!raw) {
    // Sem legenda: usa as hashtags só como último recurso (raro).
    return fitThreadsText((hashtags ?? '').trim());
  }
  const paras = raw
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const hook = paras[0] ?? raw;
  const cta = paras.length > 1 ? paras[paras.length - 1] : '';
  const parts = [hook];
  if (cta && cta !== hook) parts.push(cta);
  // Garante que nenhum LINK real se perca (pode estar no miolo que cortamos).
  const links = raw.match(/https?:\/\/\S+/g) ?? [];
  for (const link of links) {
    if (!parts.some((p) => p.includes(link))) parts.push(link);
  }
  return fitThreadsText(parts.join('\n\n'));
}

/**
 * ESPELHO de src/publish/youtube-client.ts (sanitizeYouTubeText) — mudam
 * JUNTOS. M-139: a API rejeita '<' e '>' em título/descrição.
 */
function sanitizeYouTubeText(text: string): string {
  return text.replace(/[<>]/g, "'");
}

/**
 * ESPELHO de src/publish/youtube-client.ts (buildShortTitle) — mudam JUNTOS.
 *
 * TÍTULO do YouTube Short a partir da legenda COMPLETA (caption+hashtags —
 * o dispatcher passa buildFullCaption): 1ª linha não-vazia SANITIZADA
 * (M-139), ≤95 chars, com #Shorts anexado.
 */
export function buildShortTitle(caption: string | null): string {
  const firstLine =
    sanitizeYouTubeText(caption ?? '')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? 'Novo vídeo';
  const base =
    firstLine.length > 86 ? `${firstLine.slice(0, 85).trimEnd()}…` : firstLine;
  return `${base} #Shorts`;
}

/** ESPELHO do teto oficial (5000 BYTES) com margem — youtube-client.ts. */
const DESCRIPTION_MAX_BYTES = 4900;

/**
 * ESPELHO de src/publish/youtube-client.ts (buildShortDescription) — mudam
 * JUNTOS. M-139: a legenda COMPLETA sanitizada + "\n\n#Shorts", cortada por
 * BYTES (o teto oficial é 5000 BYTES — o corte antigo por chars UTF-16
 * estourava com acento/emoji), com recuo até o último espaço (nunca corta
 * hashtag no meio) e limpeza de surrogate órfão. No browser não há Buffer —
 * TextEncoder mede os MESMOS bytes UTF-8.
 */
export function buildShortDescription(fullCaption: string): string {
  const utf8 = (s: string) => new TextEncoder().encode(s).length;
  const suffix = '\n\n#Shorts';
  const budget = DESCRIPTION_MAX_BYTES - utf8(suffix);
  let body = sanitizeYouTubeText(fullCaption);
  const truncated = utf8(body) > budget;
  while (body.length > 0 && utf8(body) > budget) {
    const overshoot = utf8(body) - budget;
    body = body.slice(0, Math.max(0, body.length - Math.ceil(overshoot / 2)));
  }
  if (truncated) {
    const lastSpace = body.lastIndexOf(' ');
    if (lastSpace > body.length - 60) body = body.slice(0, lastSpace);
  }
  body = body.replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return `${body}${suffix}`;
}

/** Prévia de UMA rede: legenda única OU título+descrição (YouTube). */
export type CaptionPreview =
  | { kind: 'single'; text: string }
  | { kind: 'youtube'; title: string; description: string };

/**
 * ESPELHO de src/publish/multi-publisher.ts (publishToPlatform) — mudam
 * JUNTOS. O switch abaixo reproduz o que o dispatcher do motor entrega a cada
 * rede:
 *   instagram → buildFullCaption (caption + "\n\n" + hashtags)
 *   threads   → buildThreadsCaption (hook + CTA, sem hashtags, ≤500)
 *   youtube   → título (buildShortTitle da legenda completa) + descrição
 *               (legenda completa + "\n\n#Shorts", teto 4900)
 * Redes SEM publicador automático (tiktok/linkedin/kwai) → null: não há
 * composição a espelhar, e a prévia nunca inventa formato.
 */
export function previewCaptionForPlatform(
  platform: string,
  caption: string | null,
  hashtags: string | null,
): CaptionPreview | null {
  switch (platform) {
    case 'instagram':
    // M-175 — a Página do Facebook recebe a MESMA legenda completa do IG
    // (caption + hashtags; o teto do FB é ~63k, folgado).
    case 'facebook':
      return { kind: 'single', text: buildFullCaption(caption, hashtags) };
    case 'threads':
      return { kind: 'single', text: buildThreadsCaption(caption, hashtags) };
    case 'youtube': {
      const full = buildFullCaption(caption, hashtags);
      return {
        kind: 'youtube',
        title: buildShortTitle(full),
        description: buildShortDescription(full),
      };
    }
    default:
      return null;
  }
}
