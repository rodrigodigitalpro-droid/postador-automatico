import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ClientConfig } from "../schemas/client-config.js";
import {
  ScheduleSuggestionSchema,
  type ScheduleSuggestion,
  type DailyInsight,
} from "./schedule-schema.js";

const MODEL = "gemini-2.0-flash-lite";

function getGeminiClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY env var is not set");
  return new GoogleGenerativeAI(apiKey);
}

const SCHEDULE_JSON_SCHEMA = `{
  "suggested_times": ["HH:MM", "HH:MM"],
  "justification": "string",
  "timezone_recommendation": "string"
}`;

function buildPrompt(config: ClientConfig, insights?: DailyInsight[]): string {
  const base = `Voce eh um especialista em marketing digital de Instagram.
Cliente: nicho="${config.nicho}", idioma="${config.idioma}", frequencia=${config.frequencia} posts/semana.

Sugira os ${config.frequencia > 3 ? 2 : 1} melhores horarios por dia para publicar conteudo de Instagram
para este nicho, baseado em boas praticas de engajamento.`;

  const insightsBlock = insights?.length
    ? `\n\nDados reais de engajamento dos ultimos 30 dias (reach e interactions por dia):\n${JSON.stringify(insights, null, 2)}\n\nUse esses dados para identificar padroes de engajamento e ajustar os horarios recomendados. Dias com maior reach/interactions indicam padrao de atividade do publico.`
    : "";

  return `${base}${insightsBlock}\n\nResponda SOMENTE com JSON valido neste formato:\n${SCHEDULE_JSON_SCHEMA}`;
}

export async function suggestSchedule(
  config: ClientConfig,
  insights?: DailyInsight[]
): Promise<ScheduleSuggestion> {
  const genAI = getGeminiClient();
  const prompt = buildPrompt(config, insights);

  const model = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: { responseMimeType: "application/json" },
  });

  const result = await model.generateContent(prompt);
  const text = result.response.text();
  const raw = text.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Gemini returned invalid JSON: ${raw.slice(0, 200)}`);
  }

  const validation = ScheduleSuggestionSchema.safeParse(parsed);
  if (!validation.success) {
    throw new Error(`Schedule suggestion failed validation: ${validation.error.message}`);
  }

  return validation.data;
}
