// trigger/image-task.ts
import { task, AbortTaskRunError, logger } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import { resolveAuthorIdentity } from "../src/orchestration/resolve-author-identity.js";
import { unlink } from "node:fs/promises";
import { assertImageWithinMetaLimits } from "../src/media/meta-limits.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import {
  reviewRenderedPost,
  selectImageRetryTargets,
  type VisualQaVerdict,
} from "../src/generation/visual-qa.js";

/**
 * image-task — Phase 3 Plan 2 task.
 *
 * Payload:
 *   script: string — texto da imagem (gerado pelo generate-content)
 *   clientConfig: unknown — validado via ClientConfigSchema dentro da task
 *
 * Returns: { url: string } — URL pública R2 da imagem PNG gerada
 *
 * Dimensões: 1080x1080 (formato quadrado Instagram, per D-05)
 * Rodapé: @instagramHandle lido do ClientConfig (per D-07)
 * Key R2: {clientId}/{YYYY-MM-DD}/{uuid32}.png (per D-16)
 *
 * Retry: 3 tentativas com backoff exponencial (1s–10s, randomizado)
 * Não retriável: payload inválido (AbortTaskRunError)
 */
export const imageTask = task({
  id: "image-task",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    script: string;
    clientConfig: unknown;
    /** M-45 — query da foto de fundo derivada do tema do post (fallback nicho). */
    imageQuery?: string;
    /**
     * M-126 — LEGENDA do post (opcional, vinda do produce-media). O editor-chefe
     * visual julga o POST MONTADO (imagem+texto juntos): promessa entregue? CTA
     * única? Ausente → o juiz avalia só a imagem (legenda vazia).
     */
    caption?: string;
  }) => {
    // Validar script — payload inválido não é retriável
    if (!payload.script || typeof payload.script !== "string") {
      throw new AbortTaskRunError("script é obrigatório e deve ser string");
    }

    // Validar clientConfig via Zod
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    console.log(`[image-task] client=${config.clientId} gerando imagem...`);

    // M-113 — gabarito único da marca: a imagem única agora renderiza com o
    // chip de identidade completo (avatar+nome), então resolve a identidade
    // pelo MESMO caminho do carrossel (best-effort → losango+handle).
    const identity = await resolveAuthorIdentity(config);
    let imageBuffer: Buffer;
    // M-126 — veredito do editor-chefe visual (null = juiz indisponível/desligado).
    let visualQa: VisualQaVerdict | null = null;
    // M-126 — render da imagem, reutilizado pelo fluxo normal e pelo RETRY
    // dirigido do juiz (só a imageQuery muda — o fix substitui a query condenada).
    const renderImage = (imageQuery: string | undefined) =>
      generateImage({
        text: payload.script,
        width: 1080,
        height: 1080,
        niche: config.nicho,
        instagramHandle: config.instagramHandle,
        imageQuery,
        authorName: identity.authorName,
        avatarPath: identity.avatarPath,
      });
    try {
      // Gerar imagem via Pillow (1080x1080, per D-05)
      imageBuffer = await renderImage(payload.imageQuery);

      // === M-126: EDITOR-CHEFE VISUAL — revisão multimodal do post MONTADO ===
      // PONTO EXATO: logo após o render, DENTRO do try (o avatar temporário da
      // identidade ainda existe pro retry) e ANTES do upload — se o juiz mandar
      // trocar a foto, só a versão final sobe pro R2. FAIL com fix de query →
      // UMA retentativa dirigida + UM re-julgamento. FAIL persistente NÃO
      // derruba a produção: o veredito viaja no retorno e o enqueue-content
      // força a publication pra 'pending' com as notas do juiz.
      visualQa = await reviewRenderedPost({
        images: [imageBuffer],
        caption: payload.caption ?? "",
        format: "image",
        niche: config.nicho,
      });
      if (visualQa && !visualQa.pass) {
        logger.warn(
          `[image-task] visual-qa: reprovado ${JSON.stringify(visualQa.issues)}`
        );
        const [target] = selectImageRetryTargets(visualQa, 1);
        if (target) {
          try {
            const retryBuffer = await renderImage(target.query);
            assertImageWithinMetaLimits(retryBuffer, "imagem do post (retry visual)");
            imageBuffer = retryBuffer;
            logger.info(
              `[image-task] visual-qa: imagem re-renderizada com query do juiz ("${target.query}")`
            );
            // Re-julga UMA vez. Juiz indisponível no re-julgamento → mantém o
            // veredito REPROVADO original (caminho seguro: vira 'pending').
            const reJudge = await reviewRenderedPost({
              images: [imageBuffer],
              caption: payload.caption ?? "",
              format: "image",
              niche: config.nicho,
            });
            if (reJudge) {
              visualQa = reJudge;
              logger.info(
                `[image-task] visual-qa: re-julgamento pós-retry: ${
                  reJudge.pass ? "aprovado" : "reprovado"
                } (scroll-stopper ${reJudge.scrollStopper}/10)`
              );
            } else {
              logger.info(
                "[image-task] visual-qa: re-julgamento indisponível — mantendo veredito reprovado"
              );
            }
          } catch (e) {
            // Retry é best-effort: falhou → a imagem original permanece.
            logger.warn(
              `[image-task] visual-qa: retry falhou (mantendo imagem original): ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        } else {
          logger.info(
            "[image-task] visual-qa: sem fix acionável de imagem — veredito segue pro chamador"
          );
        }
      } else if (visualQa) {
        logger.info(
          `[image-task] visual-qa: aprovado (scroll-stopper ${visualQa.scrollStopper}/10)`
        );
      }
    } finally {
      if (identity.avatarPath) {
        await unlink(identity.avatarPath).catch(() => {});
      }
    }

    // M-12: falha LOCAL e clara se a imagem estourar o limite da Meta.
    assertImageWithinMetaLimits(imageBuffer, "imagem do post");

    // Upload para R2 (per D-16)
    const key = makeR2Key(config.clientId, "png");
    const url = await uploadToR2(key, imageBuffer, "image/png");

    console.log(`[image-task] upload completo: ${url}`);

    // M-126 — o veredito viaja no retorno: produce-media anexa ao ProducedMedia
    // e o enqueue-content decide status/notas da publication.
    return { url, visualQa: visualQa ?? undefined };
  },
});
