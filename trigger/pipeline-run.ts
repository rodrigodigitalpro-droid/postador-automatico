// trigger/pipeline-run.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import type { GeneratedContent } from "../src/schemas/generated-content.js";
import type { PublishPayload, PublishResult } from "../src/publish/publish-schemas.js";
import { scriptToSlides } from "../src/orchestration/script-to-slides.js";
import { generateContentTask } from "./generate-content.js";
import { imageTask } from "./image-task.js";
import { carouselTask } from "./carousel-task.js";
import { videoTask } from "./video-task.js";
import { publishTask } from "./publish-task.js";

/**
 * pipeline-run — Phase 5 orchestration task.
 *
 * Coordena o fluxo completo: geracao → producao → publicacao.
 * Recebe clientConfig, chama generate-content, roteia para a task de
 * producao correta baseada no formato, traduz contratos de interface
 * (docs/interface-contracts.md), e publica no Instagram.
 *
 * Payload:
 *   clientConfig: unknown — validado via ClientConfigSchema
 *   recentFormats?: string[] — hint de diversificacao para generate-content
 *
 * Returns: PublishResult — { instagramMediaId, format, publishedAt }
 *
 * Contratos implementados:
 *   Contract 1: "video" → "reel" (format translation)
 *   Contract 2: script:string → slides:string[] via scriptToSlides()
 *   Contract 3: url → mediaUrl, urls → mediaUrls (field rename)
 *
 * Error handling:
 *   - clientConfig invalido → AbortTaskRunError (fatal, nao retenta)
 *   - Subtask falhou (ok: false) → logger.error + throw Error (retenta via retry config)
 *
 * Retry: 2 tentativas (pipeline e caro — cada subtask ja tem seu proprio retry)
 */
export const pipelineRunTask = task({
  id: "pipeline-run",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (payload: {
    clientConfig: unknown;
    recentFormats?: string[];
  }) => {
    // === Step 0: Validar clientConfig ===
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const clientConfig = configResult.data;

    logger.info("pipeline-run iniciado", {
      clientId: clientConfig.clientId,
      nicho: clientConfig.nicho,
    });

    // === Step 1: Geracao de conteudo ===
    logger.info("pipeline-run: chamando generate-content", {
      clientId: clientConfig.clientId,
    });

    const generateResult = await generateContentTask.triggerAndWait({
      clientConfig: payload.clientConfig,
      recentFormats: payload.recentFormats,
    });

    if (!generateResult.ok) {
      logger.error("pipeline-run: generate-content falhou", {
        clientId: clientConfig.clientId,
        error: generateResult.error,
      });
      throw new Error(
        `generate-content falhou: ${JSON.stringify(generateResult.error)}`
      );
    }

    const generatedContent = generateResult.output as GeneratedContent;

    logger.info("pipeline-run: conteudo gerado", {
      clientId: clientConfig.clientId,
      format: generatedContent.format,
    });

    // === Step 2: Producao de midia (roteamento por formato) ===
    let publishPayload: PublishPayload;

    switch (generatedContent.format) {
      case "image": {
        logger.info("pipeline-run: roteando para image-task", {
          clientId: clientConfig.clientId,
        });

        const imageResult = await imageTask.triggerAndWait({
          script: generatedContent.script,
          clientConfig: payload.clientConfig,
        });

        if (!imageResult.ok) {
          logger.error("pipeline-run: image-task falhou", {
            clientId: clientConfig.clientId,
            error: imageResult.error,
          });
          throw new Error(
            `image-task falhou: ${JSON.stringify(imageResult.error)}`
          );
        }

        const imageOutput = imageResult.output as { url: string };

        // Contract 3: url → mediaUrl
        publishPayload = {
          format: "image" as const,
          mediaUrl: imageOutput.url,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags,
          clientConfig: payload.clientConfig,
        };
        break;
      }

      case "carousel": {
        logger.info("pipeline-run: roteando para carousel-task", {
          clientId: clientConfig.clientId,
          slideCount: generatedContent.slides.length,
        });

        const carouselResult = await carouselTask.triggerAndWait({
          slides: generatedContent.slides,
          clientConfig: payload.clientConfig,
        });

        if (!carouselResult.ok) {
          logger.error("pipeline-run: carousel-task falhou", {
            clientId: clientConfig.clientId,
            error: carouselResult.error,
          });
          throw new Error(
            `carousel-task falhou: ${JSON.stringify(carouselResult.error)}`
          );
        }

        const carouselOutput = carouselResult.output as { urls: string[] };

        // Contract 3: urls → mediaUrls
        publishPayload = {
          format: "carousel" as const,
          mediaUrls: carouselOutput.urls,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags,
          clientConfig: payload.clientConfig,
        };
        break;
      }

      case "video": {
        // Contract 2: script:string → slides:string[] via scriptToSlides()
        const slides = scriptToSlides(generatedContent.script);

        logger.info("pipeline-run: roteando para video-task", {
          clientId: clientConfig.clientId,
          slideCount: slides.length,
        });

        const videoResult = await videoTask.triggerAndWait({
          slides,
          clientConfig: payload.clientConfig,
        });

        if (!videoResult.ok) {
          logger.error("pipeline-run: video-task falhou", {
            clientId: clientConfig.clientId,
            error: videoResult.error,
          });
          throw new Error(
            `video-task falhou: ${JSON.stringify(videoResult.error)}`
          );
        }

        const videoOutput = videoResult.output as { url: string; durationMs: number };

        // Contract 1: "video" → "reel" + Contract 3: url → mediaUrl
        publishPayload = {
          format: "reel" as const,
          mediaUrl: videoOutput.url,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags,
          clientConfig: payload.clientConfig,
        };
        break;
      }
    }

    // === Step 3: Publicacao ===
    logger.info("pipeline-run: chamando publish-task", {
      clientId: clientConfig.clientId,
      format: publishPayload.format,
    });

    const publishResult = await publishTask.triggerAndWait(publishPayload);

    if (!publishResult.ok) {
      logger.error("pipeline-run: publish-task falhou", {
        clientId: clientConfig.clientId,
        format: publishPayload.format,
        error: publishResult.error,
      });
      throw new Error(
        `publish-task falhou: ${JSON.stringify(publishResult.error)}`
      );
    }

    const result = publishResult.output as PublishResult;

    logger.info("pipeline-run concluido", {
      clientId: clientConfig.clientId,
      format: result.format,
      instagramMediaId: result.instagramMediaId,
    });

    return result;
  },
});
