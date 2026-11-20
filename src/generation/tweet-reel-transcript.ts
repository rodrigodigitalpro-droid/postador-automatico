// src/generation/tweet-reel-transcript.ts
//
// M-235 — LEGENDA EM PORTUGUÊS DO QUE É FALADO NO VÍDEO DO X (sem narração).
//
// PROBLEMA: o tweet-reel (formato que mais performa) não legendava o áudio
// original. A maioria dos clipes do radar é em inglês e boa parte do público
// assiste sem som — quem não entende a fala rola o feed. DECISÃO DO DONO:
// nunca narração/voz/TTS; a melhoria é só texto na tela.
//
// Este módulo faz a parte de IA: UMA chamada Gemini por reel (o mesmo modelo
// de transcrição do talking-head, GEMINI_TRANSCRIBE_MODEL, com withModelFallback
// do free tier) que devolve segmentos {start, end, text} já TRADUZIDOS para
// pt-BR natural. A resposta é validada com zod e normalizada por
// parseSubtitleSegments (PURA).
//
// BEST-EFFORT SEMPRE: sem chave, quota, JSON fora do contrato, nenhuma fala
// (música/silêncio) → null, e o reel sai SEM legenda, exatamente como antes.
// Nunca lança.
import { GoogleGenerativeAI } from "@google/generative-ai";
import { z } from "zod";
import { withModelFallback } from "./model-fallback.js";

/** Um trecho de fala já traduzido, em SEGUNDOS relativos ao início do clipe. */
export interface SubtitleSegment {
  start: number;
  end: number;
  text: string;
}

/**
 * M-235 — teto da mídia inline. A requisição inline do Gemini aceita ~20MB;
 * o áudio enviado é FLAC mono 16kHz (≈ 0,5MB/min), então 15MB só estoura com
 * clipe muito acima do teto de duração — nesse caso, sem legenda.
 */
export const MAX_SUBTITLE_AUDIO_BYTES = 15 * 1024 * 1024;

const SegmentSchema = z.object({
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  text: z.string(),
});

const ResponseSchema = z.object({
  segments: z.array(SegmentSchema),
});

/**
 * Prompt da transcrição traduzida. As regras de forma (segmentos curtos,
 * 1–3 s) existem porque a legenda é queimada em até 2 linhas: segmento longo
 * vira parede de texto sobre o vídeo.
 */
export const TWEET_REEL_SUBTITLE_PROMPT =
  "Você legenda vídeos curtos para um público brasileiro que assiste SEM SOM. " +
  "Ouça a FALA desta mídia e devolva legendas em português do Brasil NATURAL " +
  "(tradução fiel do sentido, como um legendador profissional faria — nunca " +
  "tradução palavra por palavra). Se a fala já estiver em português, só " +
  "transcreva e segmente. Regras: segmentos CURTOS, de 1 a 3 segundos cada, " +
  "com no máximo 80 caracteres; acompanhe o ritmo da fala; não invente nada " +
  "que não foi dito; não descreva música, ruídos nem sons ([música], [risos]); " +
  "sem emojis, sem hashtags, sem markdown. Os campos start e end são números " +
  "em SEGUNDOS (decimais) relativos ao início da mídia. Se NÃO houver fala " +
  "(só música, silêncio ou ruído), responda {\"segments\":[]}. Responda APENAS " +
  "JSON válido, exatamente neste formato: " +
  '{"segments":[{"start":<segundos>,"end":<segundos>,"text":"<legenda>"}]}';

/** Remove marcações de som/música que o modelo às vezes devolve apesar do prompt. */
function cleanSegmentText(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*(música|music|risos|laughs?|aplausos|applause)[^)]*\)/gi, " ")
    .replace(/[♪♫*#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * PURA — valida e normaliza a resposta do Gemini.
 *
 * Contrato: JSON fora do schema (zod) → null (sem legenda). Dentro do schema,
 * descarta segmentos sem texto ou com end ≤ start, ordena por start e corta
 * sobreposição (o fim de um não passa do início do próximo — duas legendas
 * empilhadas na tela). Nenhum segmento válido (sem fala) → null.
 */
export function parseSubtitleSegments(raw: string): SubtitleSegment[] | null {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const result = ResponseSchema.safeParse(parsed);
  if (!result.success) return null;

  const segs = result.data.segments
    .map((s) => ({ start: s.start, end: s.end, text: cleanSegmentText(s.text) }))
    .filter((s) => s.text.length > 0 && s.end > s.start)
    .sort((a, b) => a.start - b.start);

  for (let i = 0; i < segs.length - 1; i++) {
    if (segs[i].end > segs[i + 1].start) segs[i].end = segs[i + 1].start;
  }
  const valid = segs.filter((s) => s.end > s.start);
  return valid.length > 0 ? valid : null;
}

/**
 * M-235 — transcreve + traduz a fala do clipe em UMA chamada Gemini.
 * NUNCA lança: qualquer falha → null (reel sem legenda, igual a antes).
 */
export async function transcribeTweetReelSubtitles(
  audio: Buffer,
  mimeType: string
): Promise<SubtitleSegment[] | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(
      "[tweet-reel-transcript] M-235: GEMINI_API_KEY ausente — reel sai sem legenda"
    );
    return null;
  }
  if (!audio || audio.length === 0 || audio.length > MAX_SUBTITLE_AUDIO_BYTES) {
    console.warn(
      `[tweet-reel-transcript] M-235: áudio fora do limite (${audio?.length ?? 0}b) — reel sai sem legenda`
    );
    return null;
  }

  // Mesmo modelo (e override) da transcrição do talking-head (W-41).
  const primary = process.env.GEMINI_TRANSCRIBE_MODEL ?? "gemini-2.5-flash";
  let usedModel = primary;
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const result = await withModelFallback((modelName) => {
      usedModel = modelName;
      return genAI
        .getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0, // transcrição/tradução fiel — sem criatividade
          },
        })
        .generateContent([
          { text: TWEET_REEL_SUBTITLE_PROMPT },
          { inlineData: { mimeType, data: audio.toString("base64") } },
        ]);
    }, primary);
    // Tag `gemini-quota` (grep do watchdog/dashboard): custo por reel visível.
    console.log(
      `[tweet-reel-transcript] gemini-quota: legenda do tweet-reel (M-235) — 1 chamada (${usedModel})`
    );
    const segments = parseSubtitleSegments(result.response.text());
    if (!segments) {
      console.info(
        "[tweet-reel-transcript] M-235: sem fala ou resposta fora do contrato — reel sai sem legenda"
      );
    }
    return segments;
  } catch (err) {
    console.warn(
      `[tweet-reel-transcript] M-235: transcrição falhou (${usedModel}) — reel sai sem legenda: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
