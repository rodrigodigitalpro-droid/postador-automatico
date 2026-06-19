// trigger/video-talkinghead-task.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { eq, and } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications } from "../src/db/schema.js";
import { transcribeAudioWithTimestamps } from "../src/generation/gemini-client.js";
import { tryGeminiImage } from "../src/media/image-generator.js";
import { buildTalkingHeadVideo } from "../src/media/video-builder.js";
import { fetchBackgroundMusic } from "../src/media/music-fetcher.js";
import { getCachedMusicTrend } from "../src/intelligence/market-intel.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";

/**
 * video-talkinghead-task (W-41) — REEL a partir de um VÍDEO DO ROSTO enviado
 * pelo usuário (modo "talking-head").
 *
 * Fluxo:
 *   1. baixa o vídeo do rosto do R2 (a URL gravada na publication 'reel');
 *   2. transcreve o áudio REAL com timestamps por palavra (Gemini, sem TTS);
 *   3. gera b-roll por IA (Gemini image) — 1 imagem por BLOCO de b-roll, com
 *      prompts derivados das frases-chave da transcrição;
 *   4. monta o reel editado (buildTalkingHeadVideo) replicando a EDL aprovada
 *      do protótipo (face/split/full + legenda karaokê + áudio real + música
 *      opcional com ducking);
 *   5. faz upload para o R2;
 *   6. ATUALIZA a publication: mediaUrl = reel editado, mantendo status
 *      'pending' (o usuário revisa antes de publicar).
 *
 * Gate: o disparo é feito por createVideoPost só quando VIDEO_TALKINGHEAD!=="off"
 * (default ON). Com "off", o post permanece com o vídeo cru (comportamento atual).
 *
 * Payload:
 *   publicationId: string — a publication 'reel' pendente a ser editada
 *   userVideoUrl: string  — URL pública R2 do vídeo do rosto enviado
 *   clientConfig: unknown — usado apenas para nicho/clientId (música + key R2)
 *
 * Returns: { url: string, durationMs: number }
 *
 * Retry: 2 (vídeo é caro). Erros não-retriáveis viram AbortTaskRunError.
 */
export const videoTalkingHeadTask = task({
  id: "video-talkinghead-task",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (payload: {
    publicationId: string;
    userVideoUrl: string;
    clientConfig?: { clientId?: string; nicho?: string } | null;
  }) => {
    if (!payload.publicationId) {
      throw new AbortTaskRunError("video-talkinghead-task requer publicationId");
    }
    if (!payload.userVideoUrl) {
      throw new AbortTaskRunError("video-talkinghead-task requer userVideoUrl");
    }

    const clientId = payload.clientConfig?.clientId?.trim() || "talkinghead";
    const nicho = payload.clientConfig?.nicho?.trim() || "geral";

    logger.info("video-talkinghead iniciado", {
      publicationId: payload.publicationId,
      clientId,
    });

    // === Step 1: baixar o vídeo do rosto do R2 ===
    const res = await fetch(payload.userVideoUrl);
    if (!res.ok) {
      throw new Error(`Falha ao baixar o vídeo do usuário: HTTP ${res.status}`);
    }
    const faceVideoBuffer = Buffer.from(await res.arrayBuffer());
    if (faceVideoBuffer.length === 0) {
      throw new Error("Vídeo do usuário vazio");
    }
    logger.info("video-talkinghead: vídeo baixado", {
      bytes: faceVideoBuffer.length,
    });

    // === Step 2: transcrição com timestamps (Gemini, áudio real) ===
    const transcription = await transcribeAudioWithTimestamps(
      faceVideoBuffer,
      "video/mp4"
    );
    logger.info("video-talkinghead: transcrição concluída", {
      words: transcription.words.length,
    });

    // === Step 3: b-roll por IA (1 imagem por bloco) ===
    // Frases-chave: dividimos a transcrição em N trechos e geramos um prompt
    // cinematográfico vertical "no text" por trecho. Falha de uma imagem não
    // derruba o reel — o planner usa só as imagens que existirem.
    const BROLL_BLOCKS = Number(process.env.VIDEO_TALKINGHEAD_BROLL ?? "5");
    const phrases = pickKeyPhrases(transcription.text, BROLL_BLOCKS);
    const brollBuffers: Buffer[] = [];
    for (let i = 0; i < phrases.length; i++) {
      try {
        const img = await tryGeminiImage(buildBrollPrompt(phrases[i], nicho), 1080, 1920);
        if (img && img.length > 0) {
          brollBuffers.push(img);
        }
      } catch (err) {
        logger.warn("video-talkinghead: b-roll falhou (ignorando bloco)", {
          index: i,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    logger.info("video-talkinghead: b-roll gerado", {
      requested: phrases.length,
      generated: brollBuffers.length,
    });

    // === Step 4: música de fundo (opcional, com ducking) ===
    let musicBuffer: Buffer | null = null;
    try {
      const trendMood = await getCachedMusicTrend(nicho);
      musicBuffer = await fetchBackgroundMusic(nicho, trendMood);
    } catch (err) {
      logger.warn("video-talkinghead: música indisponível (seguindo sem)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // === Step 5: montar o reel editado ===
    const jobId = randomUUID().replace(/-/g, "");
    const videoBuffer = await buildTalkingHeadVideo({
      faceVideoBuffer,
      brollBuffers,
      words: transcription.words,
      musicBuffer,
      jobId,
    });
    logger.info("video-talkinghead: reel montado", {
      mb: (videoBuffer.length / 1024 / 1024).toFixed(1),
    });

    // === Step 6: upload + atualizar a publication (mantém 'pending') ===
    const key = makeR2Key(clientId.replace(/[^a-zA-Z0-9_-]/g, "-"), "mp4");
    const url = await uploadToR2(key, videoBuffer, "video/mp4");

    await db
      .update(publications)
      .set({ mediaUrl: url, updatedAt: new Date() })
      .where(
        and(
          eq(publications.id, payload.publicationId),
          eq(publications.format, "reel")
        )
      );

    logger.info("video-talkinghead concluído", {
      publicationId: payload.publicationId,
      url,
    });

    // duração derivada do último timestamp (aprox) para o caller/telemetria.
    const last = transcription.words[transcription.words.length - 1];
    const durationMs = Math.round((last?.end ?? 0) * 1000);

    return { url, durationMs };
  },
});

/**
 * Divide o texto da transcrição em `count` trechos contíguos (frases-chave),
 * um por bloco de b-roll. Trechos curtos demais são descartados.
 */
function pickKeyPhrases(text: string, count: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || count <= 0) return [];
  const per = Math.max(1, Math.ceil(words.length / count));
  const phrases: string[] = [];
  for (let i = 0; i < words.length; i += per) {
    const phrase = words.slice(i, i + per).join(" ").trim();
    if (phrase) phrases.push(phrase);
    if (phrases.length >= count) break;
  }
  return phrases;
}

/**
 * Prompt cinematográfico vertical (9:16) para o b-roll de IA. "no text" para
 * não competir com a legenda karaokê renderizada por cima.
 */
function buildBrollPrompt(phrase: string, niche: string): string {
  return [
    `Cinematic photograph, photorealistic, dramatic moody lighting, high detail.`,
    `On-topic scene illustrating: "${phrase}" (context: ${niche}).`,
    `Vertical 9:16 composition. No text, no letters, no words, no logos, no watermark.`,
  ].join(" ");
}
