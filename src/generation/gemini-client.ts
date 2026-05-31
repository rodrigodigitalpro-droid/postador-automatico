// src/generation/gemini-client.ts
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ClientConfig } from "../schemas/client-config.js";
import { GeneratedContentSchema, type GeneratedContent } from "../schemas/generated-content.js";
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildRefineSystemPrompt,
  buildRefineUserPrompt,
} from "./build-prompt.js";

// gemini-2.5-flash: salto grande de qualidade de copy sobre o flash-lite,
// mantendo custo baixo / free tier. Override via env para experimentação.
const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

// Temperatura alta favorece hooks criativos e variedade; o schema + auto-crítica
// mantêm a saída sob controle.
const TEMPERATURE = Number(process.env.GEMINI_TEMPERATURE ?? "0.95");

// Loop de auto-crítica ligado por padrão (1 chamada extra). Desligar com "0"/"false".
const REFINE_ENABLED = !["0", "false", "off"].includes(
  (process.env.CONTENT_REFINE ?? "on").toLowerCase()
);

function getGeminiClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY env var is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

const JSON_INSTRUCTION = `
You MUST respond with ONLY valid JSON matching exactly one of these structures (no text outside the JSON):

For image format:
{"format":"image","script":"<one scroll-stopping line to overlay>","caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

For carousel format:
{"format":"carousel","slides":["<hook slide>","<point>","...","<CTA slide>"],"caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

For video format:
{"format":"video","script":"<45-90s narration script, written for the ear>","caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

Respond with valid JSON only. No markdown code blocks. No explanation.`;

/** Extrai e valida GeneratedContent do texto bruto retornado pelo Gemini. */
function parseGeneratedContent(text: string): GeneratedContent {
  const raw = text.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Gemini returned invalid JSON: ${raw.slice(0, 200)}`);
  }

  const validation = GeneratedContentSchema.safeParse(parsed);
  if (!validation.success) {
    throw new Error(`Generated content failed schema validation: ${validation.error.message}`);
  }

  return validation.data;
}

/**
 * Passe de auto-crítica: reenvia o rascunho ao modelo pedindo uma reescrita que
 * maximize engajamento. Se a reescrita falhar ou for inválida, retorna o rascunho
 * original (degradação graciosa — nunca derruba a geração por causa do refino).
 */
async function refineContent(
  genAI: GoogleGenerativeAI,
  clientConfig: ClientConfig,
  draft: GeneratedContent
): Promise<GeneratedContent> {
  try {
    const model = genAI.getGenerativeModel({
      model: MODEL,
      systemInstruction: buildRefineSystemPrompt(clientConfig) + "\n\n" + JSON_INSTRUCTION,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.7, // refino é mais cirúrgico que a criação
      },
    });

    const result = await model.generateContent(
      buildRefineUserPrompt(JSON.stringify(draft))
    );
    const refined = parseGeneratedContent(result.response.text());

    // Segurança: o refino não pode trocar o formato escolhido.
    if (refined.format !== draft.format) {
      return draft;
    }
    return refined;
  } catch {
    return draft;
  }
}

/**
 * Generates Instagram post content via Gemini API.
 * Uses JSON mode (responseMimeType: "application/json") for reliable structured output,
 * followed by an optional self-critique refine pass to maximize engagement quality.
 *
 * @param clientConfig - Validated ClientConfig object
 * @param recentFormats - Optional list of recent format decisions for diversification
 * @returns Validated GeneratedContent object
 */
export async function generateContent(
  clientConfig: ClientConfig,
  recentFormats?: string[]
): Promise<GeneratedContent> {
  const genAI = getGeminiClient();
  const systemPrompt = buildSystemPrompt(clientConfig);
  const userPrompt = buildUserPrompt(recentFormats);

  const model = genAI.getGenerativeModel({
    model: MODEL,
    systemInstruction: systemPrompt + "\n\n" + JSON_INSTRUCTION,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: TEMPERATURE,
    },
  });

  const result = await model.generateContent(userPrompt);
  const draft = parseGeneratedContent(result.response.text());

  if (!REFINE_ENABLED) {
    return draft;
  }

  return refineContent(genAI, clientConfig, draft);
}
