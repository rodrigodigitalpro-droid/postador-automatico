// src/generation/quality-gate.ts
//
// QUALITY GATE — o "editor-chefe" do modo autopilot 'gate'.
//
// Avalia o conteúdo GERADO (antes de entrar na fila) com nota 0-100.
// Nota >= QUALITY_GATE_THRESHOLD → a publicação entra como 'approved'
// (publica sozinha); abaixo → 'pending' (revisão humana).
//
// FILOSOFIA DE FALHA: em QUALQUER erro (API, JSON inválido, quota) retorna
// null e o chamador usa o caminho SEGURO ('pending'). O gate nunca aprova
// por acidente nem derruba o enqueue.
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { GeneratedContent } from "../schemas/generated-content.js";

/** Veredito do gate. */
export interface QualityVerdict {
  /** Nota 0-100 (clampada). */
  score: number;
  /** Resumo curto da avaliação (1-2 frases, PT-BR) — vai pro dashboard/relatório. */
  notes: string;
}

/** Nota mínima para auto-aprovação no modo 'gate'. Override via env. */
export const QUALITY_GATE_THRESHOLD = Number(
  process.env.QUALITY_GATE_THRESHOLD ?? "75"
);

const GATE_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/**
 * Prompt do avaliador. Critérios espelham o quality bar da geração
 * (hook, especificidade, anti-slop, voz humana, CTA) — pontuados.
 * Temperatura 0 no chamador para máxima consistência entre execuções.
 */
export function buildQualityGatePrompt(
  content: GeneratedContent,
  niche: string
): string {
  const body =
    content.format === "carousel"
      ? `SLIDES:\n${(content.slides ?? []).map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      : `SCRIPT/TEXTO PRINCIPAL:\n${content.script ?? "(vazio)"}`;

  return `Você é um EDITOR-CHEFE rigoroso de uma agência premium de social media. Avalie o post de Instagram abaixo (nicho: ${niche}) e atribua uma NOTA DE 0 A 100, somando os critérios:

1. HOOK (0-30): a primeira linha/slide para o scroll? Promessa específica, curiosidade ou quebra de padrão? Anúncio genérico de tópico = nota baixa.
2. ESPECIFICIDADE (0-20): números concretos, prazos, exemplos vívidos? Conselho genérico que serviria em qualquer nicho = nota baixa.
3. ANTI-SLOP (0-15): livre de clichês de IA ("desbloqueie", "eleve", "no mundo de hoje", "mergulhe")? Cada clichê derruba pontos.
4. VOZ HUMANA (0-20): soa como uma pessoa falando (frases curtas, ritmo, "você")? Tom de panfleto corporativo = nota baixa.
5. CTA (0-15): a legenda termina com chamada DIRETIVA e específica ao nicho + convite a comentar?

CONTEÚDO A AVALIAR:
FORMATO: ${content.format}
${body}

LEGENDA:
${content.caption}

HASHTAGS: ${content.hashtags.join(" ")}

Responda APENAS com JSON válido (sem markdown):
{"score": <0-100>, "notes": "<1-2 frases em pt-BR justificando a nota, citando o critério mais forte e o mais fraco>"}`;
}

/**
 * Parse PURO e tolerante do veredito (testável sem rede).
 * Retorna null para qualquer payload fora do contrato.
 */
export function parseQualityVerdict(raw: string): QualityVerdict | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;

  const rawScore =
    typeof obj.score === "number"
      ? obj.score
      : typeof obj.score === "string"
        ? Number(obj.score)
        : NaN;
  if (!Number.isFinite(rawScore)) return null;

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const notes = typeof obj.notes === "string" ? obj.notes.trim() : "";

  return { score, notes };
}

/**
 * Avalia o conteúdo via Gemini (temperatura 0). null = gate indisponível
 * (chamador DEVE cair para 'pending' — caminho seguro).
 */
export async function scoreContentQuality(
  content: GeneratedContent,
  niche: string
): Promise<QualityVerdict | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("[quality-gate] GEMINI_API_KEY ausente — gate indisponível");
    return null;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: GATE_MODEL,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0, // avaliação consistente entre execuções
      },
    });

    const result = await model.generateContent(
      buildQualityGatePrompt(content, niche)
    );
    return parseQualityVerdict(result.response.text());
  } catch (err) {
    console.warn(
      `[quality-gate] avaliação falhou (caindo para revisão humana): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
