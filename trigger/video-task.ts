import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import {
  generateNarrationSegments,
  totalDurationMs,
} from "../src/media/tts-generator.js";
import { fetchBackgroundMusic } from "../src/media/music-fetcher.js";
import { fetchBrollClip } from "../src/media/broll-fetcher.js";
import {
  fetchToolScreenshot,
  toolScreenshotEnabled,
} from "../src/media/tool-image-fetcher.js";
import { getCachedMusicTrend } from "../src/intelligence/market-intel.js";
import {
  buildVideo,
  buildBrollVideo,
  toRedHook,
} from "../src/media/video-builder.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { randomUUID } from "crypto";

/**
 * video-task — Phase 3 Plan 3 task.
 *
 * Payload:
 *   slides: string[] — textos dos slides (um por slide), usados para narracao e imagens
 *   clientConfig: unknown — validado via ClientConfigSchema dentro da task
 *   preRenderedSlides?: string[] — base64 de slides ja gerados pelo carousel-task (per D-09)
 *
 * Returns: { url: string, durationMs: number }
 *   url — URL publica R2 do video MP4
 *   durationMs — duracao total do video em ms
 *
 * Formato: MP4 H.264, 1080x1920 (9:16), AAC audio (per MEDIA-04)
 * Duracao: 5-90 segundos (per MEDIA-04)
 * Tamanho: < 100MB (per MEDIA-04)
 *
 * Retry: 2 tentativas (video e caro de gerar)
 * Nao retriavel: payload invalido, duracao fora do range (AbortTaskRunError)
 */
export const videoTask = task({
  id: "video-task",
  // Render pesado (ffmpeg + TTS + b-roll): precisa de mais tempo e CPU do
  // que o global de 300s / small-1x comporta.
  maxDuration: 900,
  machine: "large-1x",
  retry: {
    maxAttempts: 2, // Menos retries — video e caro de gerar
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (payload: {
    /** Textos dos slides (um por slide) — usados para narracao E para gerar imagens */
    slides: string[];
    /** Config do cliente — validado via ClientConfigSchema */
    clientConfig: unknown;
    /** Buffers base64 de slides ja gerados pelo carousel-task (opcional, per D-09) */
    preRenderedSlides?: string[];
    /** M-45 — query da foto de fundo derivada do tema do post (fallback nicho). */
    imageQuery?: string;
    /**
     * M-54 (doutrina @odanilogato) — frase-âncora do HOOK gerada pela IA
     * (caixa alta, 5-9 palavras). Vira a TARJA VERMELHA dos 0-3s. Ausente/vazio
     * → cai na 1ª frase do roteiro (fallback) — nunca fica sem hook.
     */
    hookFrase?: string;
    /**
     * M-75 — b-roll POR CENA (alinhado por índice aos slides): query do tema da
     * cena (o QUE mostrar) e domínio oficial quando a cena cita ferramenta
     * nomeada (p/ UI real). Ausentes → b-roll cai na query genérica do nicho.
     */
    brollQueries?: string[];
    brollDomains?: string[];
    /**
     * M-66 — mood da trilha de fundo casado ao TOM deste vídeo (escolhido pela
     * IA que gerou o roteiro). 1ª preferência na busca da música; ausente/
     * inválido → cai na tendência do nicho (comportamento atual).
     */
    musicMood?: string;
  }) => {
    // === Validacao ===

    if (!Array.isArray(payload.slides) || payload.slides.length === 0) {
      throw new AbortTaskRunError("slides deve ser array nao-vazio");
    }

    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    console.log(
      `[video-task] client=${config.clientId} slides=${payload.slides.length}`
    );

    // === Gerar narracao por slide (D-10) ===

    console.log("[video-task] gerando narracao...");
    const narrationSegments = await generateNarrationSegments(
      payload.slides,
      config.idioma
    );

    const totalMs = totalDurationMs(narrationSegments);
    console.log(`[video-task] duracao total narracao: ${totalMs}ms`);

    if (totalMs < 5_000) {
      throw new AbortTaskRunError(
        `Narracao muito curta (${totalMs}ms). Minimo 5 segundos para Reels.`
      );
    }
    if (totalMs > 90_000) {
      throw new AbortTaskRunError(
        `Narracao muito longa (${totalMs}ms). Maximo 90 segundos para Reels.`
      );
    }

    // === Gerar ou reusar slides (D-09) ===

    let slideBuffers: Buffer[];

    if (
      payload.preRenderedSlides &&
      payload.preRenderedSlides.length === payload.slides.length
    ) {
      // Reusar slides ja gerados pelo carousel-task
      console.log("[video-task] reusando slides pre-renderizados");
      slideBuffers = payload.preRenderedSlides.map((b64) =>
        Buffer.from(b64, "base64")
      );
    } else {
      // Gerar slides frescos em formato 1080x1920 (9:16, per D-05)
      console.log("[video-task] gerando slides 9:16...");
      slideBuffers = [];
      for (let i = 0; i < payload.slides.length; i++) {
        const buf = await generateImage({
          text: payload.slides[i],
          width: 1080,
          height: 1920, // 9:16 para video
          niche: config.nicho,
          instagramHandle: config.instagramHandle,
          slideNumber: i + 1,
          totalSlides: payload.slides.length,
          imageQuery: payload.imageQuery,
        });
        slideBuffers.push(buf);
      }
    }

    // === Buscar musica de fundo (D-12) ===

    console.log("[video-task] buscando musica de fundo...");
    // M-41: mood de trilha em alta hoje no nicho (cache do pulso de mercado —
    // leitura pura, zero chamada de IA). Sem cache → mood padrão do nicho.
    const trendMood = await getCachedMusicTrend(config.nicho);
    if (trendMood) {
      console.log(`[video-task] mood de trilha em alta hoje: ${trendMood}`);
    }
    const musicBuffer = await fetchBackgroundMusic(
      config.nicho,
      trendMood,
      payload.musicMood
    );
    if (musicBuffer) {
      console.log(
        `[video-task] musica encontrada: ${musicBuffer.length} bytes`
      );
    } else {
      console.log(
        "[video-task] sem musica de fundo — continuando apenas com narracao"
      );
    }

    // === Montar video (D-13, D-14, D-15) ===
    // Caminho PREMIUM (M-01): cenas de b-roll reais por segmento, com
    // fallback por-cena para o still e fallback TOTAL para o slideshow em
    // qualquer falha. Desligável com VIDEO_STYLE=slideshow.
    console.log("[video-task] montando video...");
    const jobId = randomUUID().replace(/-/g, "");
    // M-54 — HOOK VERMELHO (doutrina @odanilogato): a frase-âncora gerada pela
    // IA (payload.hookFrase) vira a TARJA VERMELHA dos 0-3s. Fallback: a 1ª
    // frase do roteiro (primeiro slide) — nunca fica sem hook. toRedHook
    // normaliza (caixa alta, sem pontuação, truncado) e devolve null se vazio.
    const hookFrase =
      toRedHook(payload.hookFrase) ?? toRedHook(payload.slides[0]);
    if (!payload.hookFrase) {
      console.log(
        "[video-task] hookFrase ausente — usando 1ª frase do roteiro como hook"
      );
    }
    let videoBuffer: Buffer;

    const brollEnabled =
      process.env.VIDEO_STYLE !== "slideshow" && !!process.env.PIXABAY_API_KEY;

    if (brollEnabled) {
      console.log("[video-task] buscando cenas de b-roll...");
      const clipBuffers: (Buffer | null)[] = [];
      // M-75 — b-roll POR CENA: cada cena tenta (a) a UI REAL da ferramenta (se a
      // IA deu o domínio e o screenshot está ligado — gated F-22), entrando como
      // STILL daquela cena; senão (b) um clipe Pixabay RELEVANTE ao tema da cena
      // (brollQueries). Cap de screenshots/reel protege o free tier do Microlink.
      // Tudo cai gracioso pro clipe do nicho → still → slideshow (nada quebra).
      let shotsUsed = 0;
      const MAX_SHOTS = 3;
      for (let i = 0; i < narrationSegments.length; i++) {
        const minDurationSec = Math.min(
          8,
          Math.ceil(narrationSegments[i].durationMs / 1000)
        );
        const domain = payload.brollDomains?.[i];
        if (domain && shotsUsed < MAX_SHOTS && toolScreenshotEnabled()) {
          const shot = await fetchToolScreenshot(domain, { vertical: true });
          if (shot) {
            slideBuffers[i] = shot; // a cena mostra a UI real (still + caption)
            clipBuffers.push(null); // sem clipe → o builder usa o still desta cena
            shotsUsed++;
            continue;
          }
        }
        clipBuffers.push(
          await fetchBrollClip(config.nicho, {
            index: i,
            minDurationSec,
            query: payload.brollQueries?.[i], // M-75 — tema desta cena
          })
        );
      }
      const found = clipBuffers.filter(Boolean).length;
      console.log(
        `[video-task] b-roll: ${found}/${clipBuffers.length} cenas encontradas`
      );

      if (found > 0) {
        try {
          videoBuffer = await buildBrollVideo({
            clipBuffers,
            slideBuffers,
            narrationSegments,
            musicBuffer,
            jobId,
            hookFrase,
          });
        } catch (err) {
          console.warn(
            `[video-task] b-roll falhou, caindo para slideshow: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
          videoBuffer = await buildVideo({
            slideBuffers,
            narrationSegments,
            musicBuffer,
            jobId: `${jobId}f`,
            hookFrase,
          });
        }
      } else {
        videoBuffer = await buildVideo({
          slideBuffers,
          narrationSegments,
          musicBuffer,
          jobId,
          hookFrase,
        });
      }
    } else {
      videoBuffer = await buildVideo({
        slideBuffers,
        narrationSegments,
        musicBuffer,
        jobId,
        hookFrase,
      });
    }

    console.log(
      `[video-task] video gerado: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
    );

    // === Upload para R2 ===

    const key = makeR2Key(config.clientId, "mp4");
    const url = await uploadToR2(key, videoBuffer, "video/mp4");

    console.log(`[video-task] upload completo: ${url}`);

    return { url, durationMs: totalMs };
  },
});
