import { task, logger, metadata, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import {
  PublishPayloadSchema,
  type PublishPayload,
  type PublishResult,
} from "../src/publish/publish-schemas.js";
import { MetaApiClient } from "../src/publish/meta-client.js";

export const publishTask = task({
  id: "publish-task",
  retry: {
    maxAttempts: 5,
    factor: 2,
    minTimeoutInMs: 2000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  maxDuration: 600, // 10 min — necessário para poll de Reel (até 5 min)
  run: async (payload: PublishPayload, { ctx }) => {
    // === Validação do payload ===
    const parseResult = PublishPayloadSchema.safeParse(payload);
    if (!parseResult.success) {
      throw new AbortTaskRunError(
        `Payload inválido: ${parseResult.error.message}`
      );
    }
    const validPayload = parseResult.data;

    // === Validação do clientConfig ===
    const configResult = ClientConfigSchema.safeParse(validPayload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `clientConfig inválido: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    // === Ler access token ===
    const accessToken = process.env[config.instagram.accessTokenEnvVar];
    if (!accessToken) {
      throw new AbortTaskRunError(
        `Token não encontrado na env var: ${config.instagram.accessTokenEnvVar}`
      );
    }

    // === Logging e metadata iniciais (PUB-05) ===
    const attempt = ctx.attempt.number;
    logger.info("publicação iniciada", {
      clientId: config.clientId,
      format: validPayload.format,
      attempt,
      igUserId: config.instagram.pageId,
    });

    metadata.set("status", "tentativa");
    metadata.set("format", validPayload.format);
    metadata.set("clientId", config.clientId);
    metadata.set("attempt", attempt);

    // === Verificar se já publicou (proteção contra duplicação — T-4-02) ===
    const existingMediaId = metadata.get("instagramMediaId");
    if (existingMediaId && typeof existingMediaId === "string") {
      logger.info(
        "publicação já realizada em tentativa anterior — retornando resultado existente",
        {
          instagramMediaId: existingMediaId,
          format: validPayload.format,
        }
      );
      return {
        instagramMediaId: existingMediaId,
        format: validPayload.format,
        publishedAt: metadata.get("publishedAt") as string,
      } satisfies PublishResult;
    }

    // === Montar caption final ===
    const hashtagString = validPayload.hashtags
      .map((h) => (h.startsWith("#") ? h : `#${h}`))
      .join(" ");
    const fullCaption =
      validPayload.caption + (hashtagString ? "\n\n" + hashtagString : "");

    // === Publicar via MetaApiClient ===
    const client = new MetaApiClient(config.instagram.pageId, accessToken);

    let mediaId: string;
    try {
      switch (validPayload.format) {
        case "image":
          mediaId = await client.publishImage(validPayload.mediaUrl, fullCaption);
          break;
        case "carousel":
          mediaId = await client.publishCarousel(
            validPayload.mediaUrls,
            fullCaption
          );
          break;
        case "reel":
          // W-41 — passa cover_url SÓ quando o payload trouxer a capa; sem ela,
          // a chamada é idêntica ao comportamento anterior (fallback gracioso).
          mediaId = validPayload.coverUrl
            ? await client.publishReel(
                validPayload.mediaUrl,
                fullCaption,
                validPayload.coverUrl
              )
            : await client.publishReel(validPayload.mediaUrl, fullCaption);
          break;
      }
    } catch (error) {
      // Se AbortTaskRunError, propagar (erro fatal, não retenta)
      if (error instanceof AbortTaskRunError) {
        logger.error("publicação falhou — erro fatal", {
          clientId: config.clientId,
          format: validPayload.format,
          status: "falhou",
          error: error.message,
          attempt,
        });
        metadata.set("status", "falhou");
        metadata.set("errorMessage", error.message);
        throw error;
      }

      // Erro transitório — logar e relançar para retry
      const msg = error instanceof Error ? error.message : String(error);
      logger.error("publicação falhou — erro transitório, será retentada", {
        clientId: config.clientId,
        format: validPayload.format,
        status: "tentativa",
        error: msg,
        attempt,
      });
      metadata.set("status", "tentativa");
      metadata.set("errorMessage", msg);
      throw error;
    }

    // === Sucesso — registrar (PUB-05) ===
    const publishedAt = new Date().toISOString();

    // Gravar mediaId IMEDIATAMENTE para proteção contra duplicação (T-4-02)
    metadata.set("instagramMediaId", mediaId);
    metadata.set("publishedAt", publishedAt);
    metadata.set("status", "publicado");

    logger.info("publicação concluída", {
      clientId: config.clientId,
      format: validPayload.format,
      status: "publicado",
      instagramMediaId: mediaId,
      attempt,
    });

    return {
      instagramMediaId: mediaId,
      format: validPayload.format,
      publishedAt,
    } satisfies PublishResult;
  },
});
