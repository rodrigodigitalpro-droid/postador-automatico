// trigger/pipeline-run.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import type { GeneratedContent } from "../src/schemas/generated-content.js";
import type { PublishPayload, PublishResult } from "../src/publish/publish-schemas.js";
import { produceMedia } from "../src/orchestration/produce-media.js";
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

    // === Step 2: Producao de midia (via helper reutilizavel — Parte 4) ===
    const produced = await produceMedia(
      generatedContent,
      clientConfig,
      payload.clientConfig,
      {
        imageTask: (p) => imageTask.triggerAndWait(p),
        carouselTask: (p) => carouselTask.triggerAndWait(p),
        videoTask: (p) => videoTask.triggerAndWait(p),
      },
      logger
    );

    // Montar publish payload a partir da midia produzida (mesmos contratos).
    let publishPayload: PublishPayload;
    switch (produced.format) {
      case "image":
        publishPayload = {
          format: "image" as const,
          mediaUrl: produced.mediaUrl,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags ?? [],
          clientConfig: payload.clientConfig,
        };
        break;
      case "carousel":
        publishPayload = {
          format: "carousel" as const,
          mediaUrls: produced.mediaUrls,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags ?? [],
          clientConfig: payload.clientConfig,
        };
        break;
      case "reel":
        publishPayload = {
          format: "reel" as const,
          mediaUrl: produced.mediaUrl,
          caption: generatedContent.caption,
          hashtags: generatedContent.hashtags ?? [],
          clientConfig: payload.clientConfig,
        };
        break;
      default:
        // O pipeline single-client (legado) só publica image/carousel/reel.
        // Posts de texto puro (Threads) vivem no fluxo SaaS (enqueue-content).
        throw new Error(
          `pipeline-run (single-client) não publica format '${produced.format}'`
        );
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
