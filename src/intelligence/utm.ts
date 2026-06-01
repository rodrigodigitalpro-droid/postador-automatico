/**
 * utm — Construção de links rastreáveis (Fase 4 "instrumentação de conversão").
 *
 * Funções PURAS e testáveis. Não tocam em banco/rede.
 *
 * Fluxo de rastreamento:
 *   1. Cada post de oferta recebe um SHORT CODE estável derivado do id da
 *      publicação (determinístico → testável, sem estado).
 *   2. O link compartilhado/na bio é `${appUrl}/r/${shortCode}` (curto, limpo).
 *   3. Esse redirecionador registra o clique e faz 302 para a `trackedUrl` —
 *      a URL de destino com parâmetros UTM (source/medium/campaign/content).
 *
 * Assim medimos o funil pós-post: impressões → cliques (link_clicks) → destino.
 */

const BASE62 =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Codifica um inteiro não-negativo (BigInt) em base62. */
function toBase62(n: bigint): string {
  if (n === 0n) return "0";
  let out = "";
  let x = n;
  const base = BigInt(BASE62.length);
  while (x > 0n) {
    out = BASE62[Number(x % base)] + out;
    x = x / base;
  }
  return out;
}

/**
 * Short code DETERMINÍSTICO a partir do id da publicação (UUID). Usa os
 * primeiros 12 dígitos hex (48 bits de aleatoriedade do UUID) → base62.
 * Mesmo id ⇒ mesmo código (idempotente, testável). Fallback: hash FNV-1a.
 */
export function shortCodeFromId(id: string): string {
  const hex = id.replace(/[^0-9a-fA-F]/g, "").slice(0, 12);
  if (hex.length >= 8) {
    return toBase62(BigInt("0x" + hex)).slice(0, 10);
  }
  // Fallback p/ ids não-hex: FNV-1a 32 bits.
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return toBase62(BigInt(h));
}

/** slug curto p/ valores de UTM (campaign): minúsculas, [a-z0-9-]. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // remove acentos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export interface UtmParams {
  source: string;
  medium: string;
  campaign: string;
  content?: string;
  term?: string;
}

/**
 * Acrescenta parâmetros UTM a uma URL, preservando query existente.
 * Retorna null se a URL base for inválida. PURA.
 */
export function buildUtmUrl(
  baseUrl: string,
  params: UtmParams
): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }

  url.searchParams.set("utm_source", params.source);
  url.searchParams.set("utm_medium", params.medium);
  url.searchParams.set("utm_campaign", params.campaign);
  if (params.content) url.searchParams.set("utm_content", params.content);
  if (params.term) url.searchParams.set("utm_term", params.term);

  return url.toString();
}

export interface BuildTrackedLinkInput {
  destinationUrl: string;
  publicationId: string;
  appUrl: string;
  pillar?: string | null;
  stage?: string | null;
  /** Plataforma de origem (default 'instagram'). */
  source?: string;
}

export interface TrackedLink {
  /** Código curto estável (também gravado em publications.shortCode). */
  shortCode: string;
  /** Link a compartilhar/colocar na bio: `${appUrl}/r/${shortCode}`. */
  redirectUrl: string;
  /** URL de destino final com UTMs (gravada em publications.trackedUrl). */
  trackedUrl: string;
}

/**
 * Constrói o link rastreável de um post. Retorna null se a URL de destino for
 * inválida (o chamador simplesmente não grava link nenhum). PURA.
 */
export function buildTrackedLink(
  input: BuildTrackedLinkInput
): TrackedLink | null {
  const shortCode = shortCodeFromId(input.publicationId);

  const campaignParts = [input.stage, input.pillar]
    .filter((p): p is string => !!p && p.trim().length > 0)
    .map(slugify)
    .filter((p) => p.length > 0);
  const campaign = campaignParts.length > 0 ? campaignParts.join("-") : "organic";

  const trackedUrl = buildUtmUrl(input.destinationUrl, {
    source: input.source ?? "instagram",
    medium: "social",
    campaign,
    content: shortCode,
  });

  if (!trackedUrl) return null;

  const appBase = input.appUrl.replace(/\/+$/, "");
  return {
    shortCode,
    redirectUrl: `${appBase}/r/${shortCode}`,
    trackedUrl,
  };
}
