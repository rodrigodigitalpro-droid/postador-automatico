import { EdgeTTS, Constants } from "@andresaya/edge-tts";
import ffmpegLib from "fluent-ffmpeg";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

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
// M-88 — voz MASCULINA por padrão no PT-BR (coerência com o perfil do fundador;
// feedback direto). Antônio é a voz neural masculina nativa do Edge em pt-BR.
// Override por env TTS_VOICE_PT_BR (ex.: a voz clonada quando houver créditos).
const DEFAULT_VOICE_MAP: Record<string, string> = {
  "pt-BR": "pt-BR-AntonioNeural",
  "en-US": "en-US-AndrewMultilingualNeural",
  "es-ES": "es-ES-AlvaroNeural",
};

// M-109 #controle-de-marca — vozes Edge FEMININAS equivalentes por idioma, para
// o preset 'feminina' escolhido pela conta no painel. Cada uma é a contraparte
// neural feminina do mapa masculino acima (Francisca ↔ Antônio em pt-BR; Ava
// Multilingual ↔ Andrew Multilingual em en-US; Elvira ↔ Alvaro em es-ES).
const FEMALE_VOICE_MAP: Record<string, string> = {
  "pt-BR": "pt-BR-FranciscaNeural",
  "en-US": "en-US-AvaMultilingualNeural",
  "es-ES": "es-ES-ElviraNeural",
};

// M-109 — preset de voz do reel: gênero consistente NAS DUAS pontas do pipeline
// (Gemini TTS natural + Edge no fallback). Sem preset → comportamento atual
// (envs GEMINI_TTS_VOICE / TTS_VOICE_* mandam).
export type VoicePreset = "masculina" | "feminina";

/** Voz do Gemini TTS por preset (masculina = Charon; feminina = Kore). */
const GEMINI_VOICE_BY_PRESET: Record<VoicePreset, string> = {
  masculina: "Charon",
  feminina: "Kore",
};

/** Mapa de vozes Edge por preset (masculina = mapa default; feminina = feminino). */
const EDGE_VOICE_MAP_BY_PRESET: Record<VoicePreset, Record<string, string>> = {
  masculina: DEFAULT_VOICE_MAP,
  feminina: FEMALE_VOICE_MAP,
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

/**
 * Voz Edge para o idioma. M-109 #controle-de-marca — precedência:
 *   1) `preset` explícito da conta ('masculina'/'feminina') VENCE — o cliente
 *      escolheu, então ignoramos a env do operador (senão a env global
 *      sobrescreveria a escolha do cliente e o preset seria inócuo);
 *   2) sem preset → env TTS_VOICE_* do operador (comportamento atual);
 *   3) senão → mapa masculino default (M-88).
 */
function resolveVoice(language: string, preset?: VoicePreset): string {
  if (preset) {
    const map = EDGE_VOICE_MAP_BY_PRESET[preset];
    return map[language] || map["pt-BR"];
  }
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
  language: string,
  // M-109 #controle-de-marca — preset de voz escolhido pela conta ('masculina'/
  // 'feminina'). Ausente → comportamento atual (envs GEMINI_TTS_VOICE / TTS_VOICE_*
  // mandam). Quando presente, casa o gênero NAS DUAS pontas (Gemini + Edge).
  voicePreset?: VoicePreset
): Promise<NarrationSegment[]> {
  // M-101 — VOZ NATURAL do Google (Gemini TTS, voz Charon) quando há uma chave
  // DEDICADA (GEMINI_TTS_API_KEY, separada da geração de conteúdo pra não roubar
  // cota). Opção A do fundador: grátis, best-effort. É ALL-OR-NOTHING por reel —
  // se QUALQUER segmento falhar (429/cota/erro), o reel INTEIRO cai pro Edge, pra
  // NUNCA trocar de voz no meio do reel (que soaria quebrado). Voz do Google
  // quando a cota permite; Edge (grátis, ilimitado) quando estoura.
  const geminiKey = process.env.GEMINI_TTS_API_KEY;
  if (geminiKey && (process.env.TTS_PROVIDER ?? "").toLowerCase() !== "edge") {
    try {
      // M-109 — preset da conta VENCE a env GEMINI_TTS_VOICE (o cliente escolheu);
      // sem preset, a env manda (comportamento atual); senão o default Charon.
      const voice = voicePreset
        ? GEMINI_VOICE_BY_PRESET[voicePreset]
        : process.env.GEMINI_TTS_VOICE || "Charon";
      const segs: NarrationSegment[] = [];
      for (const text of texts) {
        segs.push(await synthesizeGemini(text, geminiKey, voice));
      }
      return segs;
    } catch (error) {
      console.warn(
        `[tts-generator] Gemini TTS indisponível (${
          error instanceof Error ? error.message.slice(0, 90) : String(error)
        }) — reel inteiro no Edge (voz consistente)`
      );
      // cai pro caminho Edge/LMNT/ElevenLabs abaixo
    }
  }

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

    segments.push(await synthesizeEdge(text, language, voicePreset));
  }

  return segments;
}

/**
 * Sintetiza um texto via Edge TTS com voz premium e prosodia dinamica.
 */
async function synthesizeEdge(
  text: string,
  language: string,
  preset?: VoicePreset
): Promise<NarrationSegment> {
  const voice = resolveVoice(language, preset);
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
 * M-101 — sintetiza via Gemini TTS (voz natural do Google, ex.: Charon). Devolve
 * MP3 (converte o PCM 24kHz/16-bit/mono da API pra MP3 = uniforme com o resto do
 * pipeline, pra o concat do reel funcionar). LANÇA em qualquer erro (429/cota/
 * rede) → o caller cai pro Edge. Doc: ai.google.dev/gemini-api/docs/speech-generation.
 */
async function synthesizeGemini(
  text: string,
  apiKey: string,
  voice: string
): Promise<NarrationSegment> {
  const model = process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;
  const body = JSON.stringify({
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
      },
    },
  });
  // Retry leve no 429 (limite por MINUTO do free-tier é baixo; um reel são várias
  // falas em sequência). Espera o Retry-After (ou ~12s) e tenta 1x mais. Se ainda
  // 429/erro, LANÇA → o reel inteiro cai pro Edge (all-or-nothing).
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status !== 429) break;
    if (attempt === 0) {
      const ra = Number(res.headers.get("retry-after"));
      await new Promise((r) =>
        setTimeout(r, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 20_000) : 12_000)
      );
    }
  }
  if (!res || !res.ok) throw new Error(`Gemini TTS HTTP ${res?.status ?? "sem resposta"}`);
  const data = (await res.json()) as {
    candidates?: {
      content?: {
        parts?: Array<{
          inlineData?: { data?: string };
          inline_data?: { data?: string };
        }>;
      };
    }[];
  };
  const part = data.candidates?.[0]?.content?.parts?.[0];
  const b64 = part?.inlineData?.data ?? part?.inline_data?.data;
  if (!b64) throw new Error("Gemini TTS: resposta sem áudio");
  const audioBuffer = await pcmToMp3(Buffer.from(b64, "base64"), 24000);
  let durationMs: number;
  try {
    durationMs = await probeDurationMs(audioBuffer);
  } catch {
    durationMs = estimateDurationMs(text);
  }
  return { text, audioBuffer, durationMs };
}

/** Cabeçalho WAV de 44 bytes para PCM 16-bit mono (embrulha o PCM cru do Gemini). */
function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const b = Buffer.alloc(44 + pcm.length);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + pcm.length, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28); // byte rate (mono 16-bit)
  b.writeUInt16LE(2, 32); // block align
  b.writeUInt16LE(16, 34); // bits/sample
  b.write("data", 36);
  b.writeUInt32LE(pcm.length, 40);
  pcm.copy(b, 44);
  return b;
}

/** Converte PCM cru (Gemini) → MP3 via ffmpeg (uniformidade com Edge/ElevenLabs). */
async function pcmToMp3(pcm: Buffer, sampleRate: number): Promise<Buffer> {
  const wavPath = path.join(os.tmpdir(), `gtts-${randomUUID()}.wav`);
  const mp3Path = path.join(os.tmpdir(), `gtts-${randomUUID()}.mp3`);
  try {
    await fs.writeFile(wavPath, pcmToWav(pcm, sampleRate));
    await execFileAsync(
      ffmpegBin(),
      ["-y", "-i", wavPath, "-codec:a", "libmp3lame", "-b:a", "96k", mp3Path],
      { maxBuffer: 64 * 1024 * 1024 }
    );
    return await fs.readFile(mp3Path);
  } finally {
    await fs.unlink(wavPath).catch(() => {});
    await fs.unlink(mp3Path).catch(() => {});
  }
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

/**
 * M-87 — quantas cenas iniciais cabem em `maxMs` de narração. Em vez de ABORTAR
 * o reel quando o roteiro passa do teto (o autopilot perdia o reel inteiro),
 * o caller apara as cenas finais até caber → reel mais curto, mas existe.
 * Retorna o nº de cenas a MANTER (≥1). Função PURA. Se a 1ª cena sozinha já
 * estoura o teto, retorna 1 (caso anômalo — o caller decide se ainda aborta).
 */
export function fitSegmentCount(
  segments: NarrationSegment[],
  maxMs: number
): number {
  let acc = 0;
  for (let i = 0; i < segments.length; i++) {
    acc += segments[i].durationMs;
    if (acc > maxMs) return Math.max(1, i); // mantém as cenas ANTES de estourar
  }
  return segments.length;
}
