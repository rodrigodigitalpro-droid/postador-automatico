import { EdgeTTS, Constants } from "@andresaya/edge-tts";
import ffmpegLib from "fluent-ffmpeg";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";

// Configurar FFPROBE_PATH se disponivel (injetado pela extension em prod) — usado para
// medir duracao de MP3 gerado pela ElevenLabs.
if (process.env.FFPROBE_PATH) {
  ffmpegLib.setFfprobePath(process.env.FFPROBE_PATH);
}

/**
 * Vozes Edge neurais premium por idioma.
 * Preferimos vozes "Multilingual" (mais naturais e expressivas). Override por env:
 *   TTS_VOICE_PT_BR, TTS_VOICE_EN_US, TTS_VOICE_ES_ES.
 */
const DEFAULT_VOICE_MAP: Record<string, string> = {
  "pt-BR": "pt-BR-ThalitaMultilingualNeural",
  "en-US": "en-US-AvaMultilingualNeural",
  "es-ES": "es-ES-XimenaMultilingualNeural",
};

const VOICE_ENV_MAP: Record<string, string> = {
  "pt-BR": "TTS_VOICE_PT_BR",
  "en-US": "TTS_VOICE_EN_US",
  "es-ES": "TTS_VOICE_ES_ES",
};

/** Prosodia levemente mais dinamica (em %), sem distorcer o calculo de durationMs. */
const PROSODY_RATE = 3; // +3% — ritmo um pouco mais animado
const PROSODY_PITCH = 2; // +2% — tom levemente mais expressivo

/** Estimativa de fala (palavras por minuto) usada como fallback de durationMs. */
const WORDS_PER_MINUTE = 150;

function resolveVoice(language: string): string {
  const envVar = VOICE_ENV_MAP[language];
  const override = envVar ? process.env[envVar] : undefined;
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  return DEFAULT_VOICE_MAP[language] || DEFAULT_VOICE_MAP["pt-BR"];
}

export interface NarrationSegment {
  text: string;
  audioBuffer: Buffer;
  durationMs: number;
}

/**
 * Gera narracao por slide. Retorna um segmento de audio para CADA texto.
 * Per D-10: duracao por slide sincronizada com o audio.
 *
 * Provider default: Edge TTS (vozes neurais premium, custo zero).
 * Provider opcional: ElevenLabs (TTS_PROVIDER=elevenlabs + ELEVENLABS_API_KEY).
 * QUALQUER falha no caminho ElevenLabs faz fallback gracioso para Edge TTS.
 */
export async function generateNarrationSegments(
  texts: string[],
  language: string
): Promise<NarrationSegment[]> {
  const provider = (process.env.TTS_PROVIDER ?? "").toLowerCase();
  // M-74 — LMNT: voz CLONADA do dono nos reels automáticos (b-roll, sem rosto).
  const useLmnt = provider === "lmnt" && !!process.env.LMNT_API_KEY;
  const useElevenLabs =
    provider === "elevenlabs" && !!process.env.ELEVENLABS_API_KEY;

  const segments: NarrationSegment[] = [];

  for (const text of texts) {
    if (useLmnt) {
      try {
        segments.push(await synthesizeLmnt(text, language));
        continue;
      } catch (error) {
        console.warn(
          `[tts-generator] LMNT falhou, fallback para Edge TTS: ${error}`
        );
      }
    } else if (useElevenLabs) {
      try {
        segments.push(await synthesizeElevenLabs(text));
        continue;
      } catch (error) {
        console.warn(
          `[tts-generator] ElevenLabs falhou, fallback para Edge TTS: ${error}`
        );
      }
    }

    segments.push(await synthesizeEdge(text, language));
  }

  return segments;
}

/**
 * Sintetiza um texto via Edge TTS com voz premium e prosodia dinamica.
 */
async function synthesizeEdge(
  text: string,
  language: string
): Promise<NarrationSegment> {
  const voice = resolveVoice(language);
  const tts = new EdgeTTS();
  await tts.synthesize(text, voice, {
    outputFormat: Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
    rate: PROSODY_RATE,
    pitch: PROSODY_PITCH,
  });

  const audioBuffer = tts.toBuffer();

  // NÃO usar tts.getDuration(): a lib estima por tamanho de buffer assumindo PCM cru
  // (bufferSize / (24000*3)), o que é grosseiramente errado para MP3 comprimido e
  // retorna ~0 — quebrando a validação de duração do vídeo. Medimos com ffprobe.
  let durationMs: number;
  try {
    durationMs = await probeDurationMs(audioBuffer);
  } catch (error) {
    console.warn(
      `[tts-generator] ffprobe falhou no Edge TTS, estimando por taxa de fala: ${error}`
    );
    durationMs = estimateDurationMs(text);
  }

  return { text, audioBuffer, durationMs };
}

/**
 * Sintetiza um texto via API REST da ElevenLabs (modelo multilingue, saida MP3).
 * Mede durationMs com ffprobe sobre o MP3; se ffprobe falhar, estima por taxa de fala.
 * Usa fetch nativo (Node 18+) — sem SDK.
 *
 * Lanca em qualquer erro (env ausente, rede, quota) para o caller fazer fallback.
 */
async function synthesizeElevenLabs(text: string): Promise<NarrationSegment> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    throw new Error("ELEVENLABS_API_KEY ausente");
  }

  // Voz default: "Rachel" (voz publica padrao da ElevenLabs). Override por env.
  const voiceId = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
  const modelId = process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2";

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0.3,
          use_speaker_boost: true,
        },
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`ElevenLabs HTTP ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuffer);

  let durationMs: number;
  try {
    durationMs = await probeDurationMs(audioBuffer);
  } catch (error) {
    console.warn(
      `[tts-generator] ffprobe falhou, estimando duracao por taxa de fala: ${error}`
    );
    durationMs = estimateDurationMs(text);
  }

  return { text, audioBuffer, durationMs };
}

/**
 * M-74 — Sintetiza via API REST do LMNT usando a voz CLONADA do dono (reels
 * automáticos de b-roll, SEM rosto). Endpoint /bytes retorna o MP3 binário direto.
 * Mede durationMs com ffprobe (fallback: taxa de fala). Lança em qualquer erro
 * → o caller faz fallback gracioso pro Edge TTS.
 *
 * Config (env do MOTOR): TTS_PROVIDER=lmnt + LMNT_API_KEY. Voz: LMNT_VOICE_ID
 * (default = voz clonada do fundador). Doc oficial:
 * https://docs.lmnt.com/api-reference/speech/synthesize-speech-bytes
 */
async function synthesizeLmnt(
  text: string,
  language: string
): Promise<NarrationSegment> {
  const apiKey = process.env.LMNT_API_KEY;
  if (!apiKey) {
    throw new Error("LMNT_API_KEY ausente");
  }

  // Voz clonada do dono (override por env). Default = voz do fundador (v_fS5...).
  const voiceId = process.env.LMNT_VOICE_ID || "v_fS5pVoQrmzRaozkusveg8i";
  const model = process.env.LMNT_MODEL || "blizzard"; // modelo atual de produção
  const lang = (language || "pt-BR").slice(0, 2).toLowerCase(); // ISO 639-1: pt/en/es

  const response = await fetch("https://api.lmnt.com/v1/ai/speech/bytes", {
    method: "POST",
    headers: {
      "X-API-Key": apiKey,
      "lmnt-version": "1.1",
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text,
      voice: voiceId,
      model,
      format: "mp3",
      language: lang,
      sample_rate: 24000,
    }),
    // Timeout (M-11): rede lenta não pode segurar a task até o maxDuration.
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`LMNT HTTP ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuffer);

  let durationMs: number;
  try {
    durationMs = await probeDurationMs(audioBuffer);
  } catch (error) {
    console.warn(
      `[tts-generator] ffprobe falhou no LMNT, estimando por taxa de fala: ${error}`
    );
    durationMs = estimateDurationMs(text);
  }

  return { text, audioBuffer, durationMs };
}

/**
 * Mede a duracao (ms) de um buffer MP3 gravando em arquivo temp e usando ffprobe.
 */
async function probeDurationMs(audioBuffer: Buffer): Promise<number> {
  const tmpPath = path.join(os.tmpdir(), `el-probe-${randomUUID()}.mp3`);
  try {
    await fs.writeFile(tmpPath, audioBuffer);
    const seconds = await new Promise<number>((resolve, reject) => {
      ffmpegLib.ffprobe(tmpPath, (err, data) => {
        if (err) {
          reject(err);
          return;
        }
        const dur = data?.format?.duration;
        if (typeof dur !== "number" || !isFinite(dur) || dur <= 0) {
          reject(new Error("ffprobe nao retornou duracao valida"));
          return;
        }
        resolve(dur);
      });
    });
    return Math.round(seconds * 1000);
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
}

/**
 * Estima durationMs por taxa de fala (~150 wpm) como fallback.
 */
function estimateDurationMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const ms = (words / WORDS_PER_MINUTE) * 60_000;
  return Math.max(1000, Math.round(ms));
}

/**
 * Calcula duracao total de todos os segmentos.
 */
export function totalDurationMs(segments: NarrationSegment[]): number {
  return segments.reduce((sum, s) => sum + s.durationMs, 0);
}
