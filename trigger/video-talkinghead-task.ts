// trigger/video-talkinghead-task.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import { eq, and } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications } from "../src/db/schema.js";
import {
  transcribeAudioWithTimestamps,
  generateReelHeadline,
  planTalkingHeadContent,
} from "../src/generation/gemini-client.js";
import { FACE_ONLY_TIPOS } from "../src/generation/talkinghead-planner.js";
import { tryGeminiImage, generateImage } from "../src/media/image-generator.js";
import { fetchToolScreenshot } from "../src/media/tool-image-fetcher.js";
import {
  buildTalkingHeadVideo,
  hookFraseFromWords,
} from "../src/media/video-builder.js";
import { fetchBackgroundMusic } from "../src/media/music-fetcher.js";
import { getCachedMusicTrend } from "../src/intelligence/market-intel.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { extractCoverFromVideo } from "../src/media/video-cover.js";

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
  // Render pesado (ffmpeg + transcrição Gemini + b-roll IA): precisa de mais
  // tempo e CPU do que o global de 300s / small-1x comporta.
  maxDuration: 900,
  machine: "large-1x",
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

    // === Step 2b: PLANO DE CONTEÚDO (F1.C) — o editor "pensa antes de cortar":
    // hook/intro/CTA = avatar direto; explicação/demo = b-roll (com brollQuery).
    // Falha → null e cai na EDL heurística + b-roll genérico (degradação graciosa).
    const planDuration =
      transcription.words[transcription.words.length - 1]?.end ?? 0;
    const contentPlan = await planTalkingHeadContent(
      transcription.words,
      planDuration
    );
    logger.info("video-talkinghead: plano de conteúdo", {
      hasPlan: !!contentPlan,
      trechos: contentPlan?.trechos.length ?? 0,
    });

    // === Step 3: b-roll por IA — SOB DEMANDA pelo plano ===
    // Com plano: 1 imagem POR TRECHO de b-roll (ordenado por t0, alinhado ao
    // brollIndex sequencial do edlFromContentPlan), usando o brollQuery do trecho.
    // Sem plano: heurística (frases-chave da transcrição). Falha de uma imagem
    // não derruba o reel.
    const BROLL_BLOCKS = Number(process.env.VIDEO_TALKINGHEAD_BROLL ?? "5");
    // M-65 #4: a seleção AQUI precisa ser IDÊNTICA à do edlFromContentPlan
    // (video-builder), que só consome b-roll quando `!faceOnly && tratamento
    // 'broll' && brollNeeded`. Sem a exclusão de FACE_ONLY_TIPOS (hook/intro/
    // cta/payoff), o task gerava MAIS imagens do que o EDL consome → os índices
    // dessincronizavam e um trecho exibia a imagem de OUTRA cena. Mesma ordem
    // (t0) garante o alinhamento com o brollIndex sequencial do EDL.
    const brollTrechos = (contentPlan?.trechos ?? [])
      .filter(
        (t) =>
          t.tratamento === "broll" &&
          t.brollNeeded &&
          !FACE_ONLY_TIPOS.has(t.tipo)
      )
      .sort((a, b) => a.t0 - b.t0);

    const brollBuffers: (Buffer | null)[] = [];
    if (brollTrechos.length > 0) {
      // F2 — UI REAL por trecho (UI-first, diretriz do fundador p/ reels):
      // screenshot MOBILE da ferramenta (brollDomain) → IA (brollQuery) só como
      // fallback. Mata o b-roll genérico quando o trecho cita uma ferramenta.
      for (const t of brollTrechos) {
        let img: Buffer | null = null;
        if (t.brollDomain) {
          try {
            img = await fetchToolScreenshot(t.brollDomain, { vertical: true });
          } catch {
            /* cai pra IA */
          }
        }
        if (!img || img.length === 0) {
          try {
            img =
              (await tryGeminiImage(
                buildBrollPrompt(t.brollQuery?.trim() || nicho, nicho),
                1080,
                1920
              )) ?? null;
          } catch (err) {
            logger.warn("video-talkinghead: b-roll IA falhou (ignorando trecho)", {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
        // M-68 #2 — push 1:1 com brollTrechos: null no slot cuja imagem falhou,
        // preservando o alinhamento trecho↔imagem (o builder cai pra 'face' nos
        // slots null em vez de exibir a imagem de OUTRO trecho).
        brollBuffers.push(img && img.length > 0 ? img : null);
      }
    } else {
      // Sem plano: fallback heurístico (frases-chave → IA), comportamento atual.
      const phrases = pickKeyPhrases(transcription.text, BROLL_BLOCKS);
      for (const phrase of phrases) {
        try {
          const img = await tryGeminiImage(buildBrollPrompt(phrase, nicho), 1080, 1920);
          if (img && img.length > 0) brollBuffers.push(img);
        } catch (err) {
          logger.warn("video-talkinghead: b-roll falhou (ignorando bloco)", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    logger.info("video-talkinghead: b-roll gerado", {
      trechos: brollTrechos.length,
      generated: brollBuffers.filter((b) => b && b.length > 0).length,
      realUi: brollTrechos.filter((t) => t.brollDomain).length,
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
    // F1.B: a frase-âncora do HOOK VERMELHO vem da 1ª FALA do vídeo (primeiras
    // ~7 palavras transcritas). buildTalkingHeadVideo/toRedHook normalizam
    // (CAIXA ALTA, sem pontuação final, wrap). Vazio → sem hook (fallback).
    // F1.B/F1.C: o hook vem do PLANO (se houver) ou das 1ªs palavras (fallback).
    const hookFrase =
      contentPlan?.hookFrase?.trim() ||
      hookFraseFromWords(transcription.words);
    const jobId = randomUUID().replace(/-/g, "");
    const videoBuffer = await buildTalkingHeadVideo({
      faceVideoBuffer,
      brollBuffers,
      words: transcription.words,
      musicBuffer,
      jobId,
      hookFrase,
      contentPlan,
    });
    logger.info("video-talkinghead: reel montado", {
      mb: (videoBuffer.length / 1024 / 1024).toFixed(1),
    });

    // === Step 5b: CAPA/thumbnail dramática (gated por TALKINGHEAD_COVER) ===
    // Manchete-gancho (IA) + imagem dramática de fundo (IA) → render da CAPA
    // 1080x1920 via render_dramatic (slide 1/2) → upload R2. Fallback gracioso:
    // QUALQUER falha aqui apenas pula a capa (coverUrl=null) sem derrubar o reel.
    let coverUrl: string | null = null;
    const coverEnabled = !["off", "0", "false"].includes(
      (process.env.TALKINGHEAD_COVER ?? "on").toLowerCase()
    );
    if (coverEnabled) {
      coverUrl = await buildReelCover({
        transcript: transcription.text,
        nicho,
        clientId,
      });
    }

    // === Step 6: upload + atualizar a publication (mantém 'pending') ===
    const key = makeR2Key(clientId.replace(/[^a-zA-Z0-9_-]/g, "-"), "mp4");
    const url = await uploadToR2(key, videoBuffer, "video/mp4");

    // M-196 — REDE DE SEGURANÇA DA CAPA. O buildReelCover acima gera imagem
    // com Gemini (custo por imagem) e está DESLIGADO desde o M-187 — ou seja,
    // na prática o reel vinha saindo sem poster e não abria na prévia do
    // painel. Um frame do próprio vídeo é grátis e mostra o que de fato está
    // no arquivo. Só entra quando não há capa: não substitui a dramática
    // quando ela existe.
    if (!coverUrl) {
      try {
        // Duração aproximada pelo fim da última palavra (mesma conta do
        // durationMs do retorno) — serve só pra escolher o instante do frame.
        const lastWord = transcription.words[transcription.words.length - 1];
        const frame = await extractCoverFromVideo(videoBuffer, lastWord?.end ?? null);
        if (frame) {
          coverUrl = await uploadToR2(
            makeR2Key(`${clientId.replace(/[^a-zA-Z0-9_-]/g, "-")}-cover`, "png"),
            frame,
            "image/png"
          );
          logger.info("video-talkinghead: M-196 capa extraída do próprio vídeo", {
            coverUrl,
          });
        }
      } catch (err) {
        logger.warn("video-talkinghead: M-196 capa indisponível (segue sem)", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await db
      .update(publications)
      .set({ mediaUrl: url, coverUrl, updatedAt: new Date() })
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

/**
 * W-41 — gera a CAPA/thumbnail dramática do reel (manchete-gancho IA sobre uma
 * imagem dramática IA), 1080x1920, e faz upload para o R2. Retorna a URL ou
 * `null` em QUALQUER falha (fallback gracioso — a capa é opcional e jamais
 * derruba o reel). Reusa render_dramatic (template "dramatic", slide 1/2) via
 * generateImage, espelhando o gen_thumb.py do protótipo.
 */
async function buildReelCover(opts: {
  transcript: string;
  nicho: string;
  clientId: string;
}): Promise<string | null> {
  let bgPath: string | undefined;
  try {
    // 1) manchete-gancho curta (IA, com fallback local embutido).
    const headline = await generateReelHeadline(opts.transcript);

    // 2) imagem dramática de fundo (IA, vertical, "no text"). Sem imagem, a
    //    capa cai para o gradiente do nicho dentro do render_dramatic.
    try {
      const bg = await tryGeminiImage(buildCoverBgPrompt(opts.nicho), 1080, 1920);
      if (bg && bg.length > 0) {
        bgPath = join(tmpdir(), `thcover-bg-${randomUUID()}.img`);
        await writeFile(bgPath, bg);
      }
    } catch (err) {
      logger.warn("video-talkinghead: imagem da capa falhou (segue sem fundo IA)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // 3) render da CAPA via render_dramatic (slide 1 de 2 = cover).
    const coverBuffer = await generateImage({
      text: headline,
      width: 1080,
      height: 1920,
      niche: opts.nicho,
      slideNumber: 1,
      totalSlides: 2,
      template: "dramatic",
      backgroundPath: bgPath,
    });
    if (!coverBuffer || coverBuffer.length === 0) return null;

    // 4) upload da capa para o R2.
    const coverKey = makeR2Key(
      `${opts.clientId.replace(/[^a-zA-Z0-9_-]/g, "-")}-cover`,
      "png"
    );
    const url = await uploadToR2(coverKey, coverBuffer, "image/png");
    logger.info("video-talkinghead: capa gerada", { url });
    return url;
  } catch (err) {
    logger.warn("video-talkinghead: capa indisponível (seguindo sem cover_url)", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    if (bgPath) await unlink(bgPath).catch(() => {});
  }
}

/**
 * Prompt da imagem DRAMÁTICA de fundo da capa (cinematográfica, vertical 9:16,
 * "no text"). Espelha o prompt do gen_thumb.py do protótipo, parametrizado pelo
 * nicho. A manchete é desenhada POR CIMA pelo render_dramatic (Archivo Black).
 */
function buildCoverBgPrompt(niche: string): string {
  return [
    "Dramatic cinematic vertical 9:16 photograph, photorealistic, no text, no letters, no words.",
    `Intense, high-contrast scene about "${niche}": a serious human face half-lit in cool dramatic light,`,
    "moody high-tech atmosphere, shallow depth of field, high detail, scroll-stopping.",
    "Leave the lower area darker for a large headline overlay. No logos, no watermark.",
  ].join(" ");
}
