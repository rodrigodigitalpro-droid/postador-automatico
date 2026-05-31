// trigger/enqueue-content.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import type { GeneratedContent } from "../src/schemas/generated-content.js";
import { produceMedia } from "../src/orchestration/produce-media.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
import { db } from "../src/db/client.js";
import { publications } from "../src/db/schema.js";
import { generateContentTask } from "./generate-content.js";
import { imageTask } from "./image-task.js";
import { carouselTask } from "./carousel-task.js";
import { videoTask } from "./video-task.js";

/**
 * enqueue-content — Fluxo SaaS: geração → FILA (pending).
 *
 * Gera conteúdo, produz a mídia (via helper produce-media) e INSERE uma linha
 * em `publications` com status='pending'. NÃO publica — a publicação ocorre
 * depois que o usuário aprova no dashboard (status='approved'), via
 * publish-approved.
 *
 * Payload:
 *   clientConfig: unknown — validado via ClientConfigSchema; exige userId e
 *     socialAccountId presentes (esta task é do fluxo SaaS multi-tenant).
 *   recentFormats?: string[] — hint de diversificação para generate-content.
 *   scheduledFor?: string — ISO 8601; quando publicar (gravado na linha).
 *
 * Returns: { publicationId, format }
 */
export const enqueueContentTask = task({
  id: "enqueue-content",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (
    payload: {
      clientConfig: unknown;
      recentFormats?: string[];
      scheduledFor?: string;
    },
    { ctx }
  ) => {
    // === Step 0: Validar clientConfig ===
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const clientConfig = configResult.data;

    // Fluxo SaaS exige identidade do dashboard.
    if (!clientConfig.userId || !clientConfig.socialAccountId) {
      throw new AbortTaskRunError(
        "enqueue-content requer clientConfig.userId e clientConfig.socialAccountId (fluxo SaaS)."
      );
    }

    logger.info("enqueue-content iniciado", {
      clientId: clientConfig.clientId,
      userId: clientConfig.userId,
      socialAccountId: clientConfig.socialAccountId,
    });

    // === Step 1: Geração de conteúdo ===
    const generateResult = await generateContentTask.triggerAndWait({
      clientConfig: payload.clientConfig,
      recentFormats: payload.recentFormats,
    });

    if (!generateResult.ok) {
      logger.error("enqueue-content: generate-content falhou", {
        clientId: clientConfig.clientId,
        error: generateResult.error,
      });
      throw new Error(
        `generate-content falhou: ${JSON.stringify(generateResult.error)}`
      );
    }

    const generatedContent = generateResult.output as GeneratedContent;

    // === Step 2: Produção de mídia (helper reutilizável — Parte 4) ===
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

    // === Step 3: INSERT na fila (status='pending') ===
    const scheduledFor = payload.scheduledFor
      ? new Date(payload.scheduledFor)
      : null;

    const row = buildPublicationRow({
      id: randomUUID(),
      userId: clientConfig.userId,
      socialAccountId: clientConfig.socialAccountId,
      generatedContent,
      produced,
      scheduledFor,
      triggerRunId: ctx.run.id,
    });

    await db.insert(publications).values(row);

    logger.info("enqueue-content: publicação enfileirada", {
      publicationId: row.id,
      format: produced.format,
      status: "pending",
    });

    return { publicationId: row.id, format: produced.format };
  },
});
