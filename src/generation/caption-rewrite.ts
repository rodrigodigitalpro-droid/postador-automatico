// src/generation/caption-rewrite.ts
//
// M-166 — AUTOCORREÇÃO DA LEGENDA pelas notas do Editor Visual (mandato do
// fundador, 21/07: "promover a autocorreção quando reprovado").
//
// PORQUÊ: o retry dirigido de imagem (M-126) já conserta os slides, mas as
// issues TEXTUAIS do veredito (tease-sem-entrega, cta-dupla) ficavam sem
// conserto — o re-julgamento reprovava de novo e o M-137 gerava um POST
// INTEIRO NOVO no mesmo slot (caso real 21/07: dois carrosséis quase iguais
// pendentes às 12:02 — a "duplicidade" da queixa). Este módulo fecha o ciclo:
// reescreve a legenda 1x com as notas do Editor (mesmo mecanismo do
// auto-conserto M-135 do Threads) e devolve pro re-julgamento.
//
// GUARDAS DETERMINÍSTICAS (a reescrita NUNCA pode piorar):
//   • vazia/curta demais → mantém a original;
//   • CTA desonesta (detectCtaViolationsInText) → mantém a original;
//   • slop duro (detectHardSlopInText) → mantém a original;
//   • idêntica → sem mudança (null).
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback, judgeGenerationConfig } from "./model-fallback.js";
import { detectCtaViolationsInText } from "./quality-gate.js";
import { detectHardSlopInText } from "./anti-slop-guard.js";

/**
 * PURA — a reescrita é aceitável no lugar da original? (testável sem rede)
 */
export function acceptRewrittenCaption(
  original: string,
  rewritten: string | null | undefined
): boolean {
  const r = (rewritten ?? "").trim();
  if (r.length < 40) return false; // vazia/mutilada
  if (r === original.trim()) return false; // sem mudança real
  if (detectCtaViolationsInText(r).length > 0) return false;
  if (detectHardSlopInText(r).length > 0) return false;
  return true;
}

/**
 * Reescreve a legenda aplicando EXATAMENTE os consertos das notas do Editor
 * Visual. 1 chamada (withModelFallback — resiliente a 429). Retorna a legenda
 * NOVA aprovada pelas guardas, ou null (falha/reescrita rejeitada) — o
 * chamador segue com a original (nunca lança).
 */
export async function rewriteCaptionFromEditorNotes(input: {
  caption: string;
  critique: string;
  niche: string;
}): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const systemInstruction =
      "Você é o editor de legendas de uma página brasileira do nicho " +
      `"${input.niche}". TAREFA DE REESCRITA: conserte a legenda aplicando ` +
      "EXATAMENTE o que as notas do revisor apontam — nada além disso. " +
      "PRESERVE o gancho, o tom, os fatos e o tamanho aproximado. NUNCA " +
      "invente número, ferramenta, oferta, material ou URL que não estejam " +
      "na legenda original. NUNCA prometa entrega por DM, link na bio ou " +
      "material futuro. Responda APENAS com a legenda final, sem comentários.";
    const prompt =
      `<legenda_original>\n${input.caption}\n</legenda_original>\n\n` +
      `<notas_do_revisor>\n${input.critique}\n</notas_do_revisor>`;
    const result = await withModelFallback((modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction,
          // M-223 — reescrita curta sem thinking (flag GEMINI_JUDGE_THINKING)
          generationConfig: { temperature: 0.4, ...judgeGenerationConfig() },
        })
        .generateContent(prompt)
    );
    const rewritten = result.response.text().trim();
    return acceptRewrittenCaption(input.caption, rewritten) ? rewritten : null;
  } catch {
    return null; // falha graciosa — o chamador mantém a original
  }
}
