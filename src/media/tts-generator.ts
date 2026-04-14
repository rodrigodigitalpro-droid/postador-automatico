import { EdgeTTS, Constants } from "@andresaya/edge-tts";

const VOICE_MAP: Record<string, string> = {
  "pt-BR": "pt-BR-FranciscaNeural",
  "en-US": "en-US-AriaNeural",
  "es-ES": "es-ES-ElviraNeural",
};

export interface NarrationSegment {
  text: string;
  audioBuffer: Buffer;
  durationMs: number;
}

/**
 * Gera narracao por slide. Retorna um segmento de audio para CADA texto.
 * Per D-10: duracao por slide sincronizada com o audio.
 */
export async function generateNarrationSegments(
  texts: string[],
  language: string
): Promise<NarrationSegment[]> {
  const voice = VOICE_MAP[language] || VOICE_MAP["pt-BR"];
  const segments: NarrationSegment[] = [];

  for (const text of texts) {
    const tts = new EdgeTTS();
    await tts.synthesize(text, voice, {
      outputFormat: Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
    });

    segments.push({
      text,
      audioBuffer: tts.toBuffer(),
      durationMs: tts.getDuration(),
    });
  }

  return segments;
}

/**
 * Calcula duracao total de todos os segmentos.
 */
export function totalDurationMs(segments: NarrationSegment[]): number {
  return segments.reduce((sum, s) => sum + s.durationMs, 0);
}
