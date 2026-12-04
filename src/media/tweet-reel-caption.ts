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
// M-234 — reparo determinístico da 1ª linha (≤ 125 caracteres antes do "mais").
import {
  firstLineGuardEnabled,
  repairFirstLine,
} from "../generation/first-line-guard.js";

/** Rótulo humano da plataforma de origem pra legenda do crédito. */
export function platformLabel(p: string): string {
  if (p === "x") return "X"; // M-134 — "via @autor — x" minúsculo ficava torto na legenda
  if (p === "x-text") return "X"; // M-151 — post de texto do X (tweet-print)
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
 * P-0009 (Playbook §5.3) — a última linha fixa de todo post da marca. Só entra
 * na conta com o bloco social_selling (a marca do dono); os clientes seguem
 * como antes.
 */
export const LINHA_FINAL_DA_MARCA = "Feito por IA. Avisado. Com fonte.";

/** PURA e idempotente — põe a linha final da marca no fim da legenda. */
export function comLinhaFinalDaMarca(caption: string): string {
  const base = (caption ?? "").trimEnd();
  if (base.endsWith(LINHA_FINAL_DA_MARCA)) return base;
  return base ? `${base}\n\n${LINHA_FINAL_DA_MARCA}` : LINHA_FINAL_DA_MARCA;
}

/** Subconjunto do input que o bloco de CRÉDITO usa (M-129). */
export type TweetReelCreditInput = Omit<TweetReelCaptionInput, "phrase">;

/**
 * M-129 — bloco de CRÉDITO da fonte ("🎥 via <autor> · <rede>" + "Fonte
 * original: <url>"), extraído de buildTweetReelCaption pra legenda GERADA
 * (tweet-reel-copy) reusar o MESMO formato sem duplicar. O crédito NUNCA vem
 * da IA — o motor appenda este bloco deterministicamente. PURA.
 */
export function buildSourceCreditBlock(input: TweetReelCreditInput): string {
  const author = (input.author || "").trim();
  // M-151 — post de TEXTO (tweet-print) leva 💬 ("print de conversa"), clipe
  // de vídeo segue com 🎥. O crédito continua 100% determinístico.
  const emoji = input.sourcePlatform === "x-text" ? "💬" : "🎥";
  // P-0009 (Playbook RB52) — sem travessão na legenda: "via @autor · X".
  const via = author
    ? `${emoji} via ${author} · ${platformLabel(input.sourcePlatform)}`
    : `${emoji} via ${platformLabel(input.sourcePlatform)}`;
  return `${via}\n\nFonte original: ${input.sourceUrl}`;
}

/**
 * Monta a legenda: frase + crédito da fonte (autor quando há, senão só a
 * plataforma) + link da fonte original + CTA honesta. PURA.
 */
export function buildTweetReelCaption(input: TweetReelCaptionInput): string {
  return [
    stripMarkdown(input.phrase).trim(),
    buildSourceCreditBlock(input),
    // CTA honesta — nunca promete DM/link na bio; aponta pra legenda/engajamento.
    "Curtiu? Salva e compartilha. 👇",
  ].join("\n\n");
}

/**
 * M-129 — legenda FINAL do tweet-reel:
 *   • com copy GERADA (legenda específica da notícia, já validada pelo
 *     tweet-reel-copy — traz o próprio CTA): caption da IA + bloco de crédito
 *     determinístico (o crédito NUNCA vem da IA, inegociável);
 *   • sem copy (null — IA indisponível/reprovada): fallback EXATO pra
 *     buildTweetReelCaption — byte a byte o comportamento de hoje.
 * M-234 — nos dois caminhos, a 1ª linha passa pelo repairFirstLine (flag
 * FIRST_LINE_GUARD, default on). PURA salvo a leitura da flag.
 */
export function composeTweetReelCaption(
  generated: { caption: string } | null,
  input: TweetReelCaptionInput
): string {
  const caption = !generated
    ? buildTweetReelCaption(input)
    : [
        // Belt determinístico do markdown também na copy gerada (o IG mostra os
        // símbolos literalmente) — mesma razão do stripMarkdown na frase.
        stripMarkdown(generated.caption).trim(),
        buildSourceCreditBlock(input),
      ].join("\n\n");
  // M-234 — se a 1ª linha estoura os ~125 caracteres que o feed mostra antes
  // do "... mais", quebra na última pontuação/espaço antes do limite. Só
  // reformata (nenhuma palavra cortada, conteúdo igual); 1ª linha curta passa
  // byte a byte. FIRST_LINE_GUARD=off desliga.
  return firstLineGuardEnabled() ? repairFirstLine(caption) : caption;
}
