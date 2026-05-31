// trigger/carousel-task.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { carouselSpecFromSlides } from "../src/media/carousel-html.js";
import { renderCarouselSlidesToPng } from "../src/media/carousel-renderer.js";

/**
 * Caminho PREMIUM OPCIONAL: rasteriza os slides como HTML -> PNG via navegador
 * headless (Playwright). Gated por CAROUSEL_RENDERER === "html". Em QUALQUER
 * erro (Playwright ausente, timeout, etc.) retorna null para fallback gracioso
 * ao caminho Pillow.
 *
 * Formato 1:1 (1080x1080) para manter o contrato de saída da task (per D-05).
 */
async function tryRenderSlidesHtml(
  slides: string[],
  config: { nicho: string; instagramHandle?: string }
): Promise<Buffer[] | null> {
  if (process.env.CAROUSEL_RENDERER !== "html") {
    return null;
  }
  try {
    const spec = carouselSpecFromSlides(slides, {
      kicker: config.nicho,
      handle: config.instagramHandle,
      format: "1:1",
    });
    const buffers = await renderCarouselSlidesToPng(spec);
    // O nº de documentos = nº total de slides (capa + conteúdo + CTA), que
    // corresponde a slides.length quando há ≥2 slides.
    if (buffers.length !== slides.length) {
      throw new Error(
        `render HTML produziu ${buffers.length} slides, esperado ${slides.length}`
      );
    }
    return buffers;
  } catch (err) {
    console.warn(
      `[carousel-task] render HTML falhou, usando fallback Pillow: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

/**
 * carousel-task — Phase 3 Plan 2 task.
 *
 * Payload:
 *   slides: string[] — textos dos slides (gerados pelo generate-content, min 2, max 10)
 *   clientConfig: unknown — validado via ClientConfigSchema dentro da task
 *   returnBuffers?: boolean — se true, retorna slideBuffers (base64) para video-task (per D-09)
 *
 * Returns: { urls: string[], slideBuffers?: string[] }
 *   urls — URLs públicas R2 de cada slide PNG
 *   slideBuffers — base64 strings dos buffers PNG (apenas se returnBuffers=true, para video-task)
 *
 * Dimensões por slide: 1080x1080 (formato quadrado Instagram, per D-05)
 * Rodapé: @instagramHandle lido do ClientConfig (per D-07)
 * Key R2: {clientId}/{YYYY-MM-DD}/{uuid32}.png (per D-16)
 * Geração sequencial: evita pico de memória (sem paralelismo)
 *
 * Retry: 3 tentativas com backoff exponencial (1s–10s, randomizado)
 * Não retriável: payload inválido (AbortTaskRunError)
 */
export const carouselTask = task({
  id: "carousel-task",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    slides: string[];
    clientConfig: unknown;
    returnBuffers?: boolean;
  }) => {
    // Validar slides — mínimo 2, máximo 10 (threat model: memory exhaustion)
    if (!Array.isArray(payload.slides) || payload.slides.length < 2) {
      throw new AbortTaskRunError(
        "slides deve ser array com pelo menos 2 elementos"
      );
    }
    if (payload.slides.length > 10) {
      throw new AbortTaskRunError("máximo de 10 slides permitido");
    }

    // Validar clientConfig via Zod
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    console.log(
      `[carousel-task] client=${config.clientId} gerando ${payload.slides.length} slides...`
    );

    const urls: string[] = [];
    const buffers: Buffer[] = [];

    // Caminho PREMIUM OPCIONAL (gated por CAROUSEL_RENDERER === "html"):
    // rasteriza os slides via HTML -> PNG. Em qualquer falha, htmlSlides é null
    // e caímos no caminho Pillow inalterado.
    const htmlSlides = await tryRenderSlidesHtml(payload.slides, {
      nicho: config.nicho,
      instagramHandle: config.instagramHandle,
    });

    // Gerar cada slide sequencialmente (evitar sobrecarga de memória, per threat model)
    for (let i = 0; i < payload.slides.length; i++) {
      const slideBuffer = htmlSlides
        ? htmlSlides[i]!
        : await generateImage({
            text: payload.slides[i],
            width: 1080,
            height: 1080,
            niche: config.nicho,
            instagramHandle: config.instagramHandle,
            slideNumber: i + 1,
            totalSlides: payload.slides.length,
          });

      // ContentType hardcoded "image/png" — nunca derivado de input (threat model: XSS)
      const key = makeR2Key(config.clientId, "png");
      const url = await uploadToR2(key, slideBuffer, "image/png");
      urls.push(url);

      if (payload.returnBuffers) {
        buffers.push(slideBuffer);
      }

      console.log(
        `[carousel-task] slide ${i + 1}/${payload.slides.length} uploaded: ${url}`
      );
    }

    // Montar resultado
    const result: { urls: string[]; slideBuffers?: string[] } = { urls };

    // Buffers convertidos para base64 — JSON não suporta Buffer diretamente
    // video-task reconverte: Buffer.from(base64, "base64") (per D-09)
    if (payload.returnBuffers && buffers.length > 0) {
      result.slideBuffers = buffers.map((b) => b.toString("base64"));
    }

    return result;
  },
});
