/**
 * tweet-reel-caption.ts — montagem PURA da legenda do "reel modo tweet" (M-111).
 *
 * Isolado do trigger/assemble-tweet-reel.ts (que puxa o SDK + banco) pra manter a
 * regra INEGOCIÁVEL de segurança editorial testável em unidade:
 *   • conteúdo de TERCEIRO é sempre CREDITADO quando identificável (autor +
 *     plataforma + link da fonte original);
 *   • CTA HONESTA — aponta pra legenda/engajamento, NUNCA promete entrega por DM
 *     nem "link na bio".
 */
import { stripMarkdown } from "../orchestration/publication-row.js";

/** Rótulo humano da plataforma de origem pra legenda do crédito. */
export function platformLabel(p: string): string {
  if (p === "reddit") return "Reddit";
  if (p === "youtube") return "YouTube";
  return p || "fonte";
}

export interface TweetReelCaptionInput {
  phrase: string;
  author?: string | null;
  sourcePlatform: string;
  sourceUrl: string;
}

/**
 * Monta a legenda: frase + crédito da fonte (autor quando há, senão só a
 * plataforma) + link da fonte original + CTA honesta. PURA.
 */
export function buildTweetReelCaption(input: TweetReelCaptionInput): string {
  const parts: string[] = [stripMarkdown(input.phrase).trim()];
  const author = (input.author || "").trim();
  const via = author
    ? `🎥 via ${author} — ${platformLabel(input.sourcePlatform)}`
    : `🎥 via ${platformLabel(input.sourcePlatform)}`;
  parts.push(via);
  parts.push("Fonte original: " + input.sourceUrl);
  // CTA honesta — nunca promete DM/link na bio; aponta pra legenda/engajamento.
  parts.push("Curtiu? Salva e compartilha. 👇");
  return parts.join("\n\n");
}
