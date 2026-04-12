// src/generation/gemini-client.ts
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ClientConfig } from "../schemas/client-config.js";
import { GeneratedContentSchema, type GeneratedContent } from "../schemas/generated-content.js";
import { buildSystemPrompt, buildUserPrompt } from "./build-prompt.js";

const MODEL = "gemini-2.5-flash-lite";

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
{"format":"image","script":"<2-4 sentences>","caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

For carousel format:
{"format":"carousel","slides":["<slide1>","<slide2>",...],"caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

For video format:
{"format":"video","script":"<45-90s narration script>","caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

Respond with valid JSON only. No markdown code blocks. No explanation.`;

/**
 * Generates Instagram post content via Gemini API.
 * Uses JSON mode (responseMimeType: "application/json") for reliable structured output.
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
    },
  });

  const result = await model.generateContent(userPrompt);
  const text = result.response.text();

  // Strip markdown code fences if present (defensive)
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
