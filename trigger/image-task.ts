// trigger/image-task.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import { resolveAuthorIdentity } from "../src/orchestration/resolve-author-identity.js";
import { unlink } from "node:fs/promises";
import { assertImageWithinMetaLimits } from "../src/media/meta-limits.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";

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
    try {
      // Gerar imagem via Pillow (1080x1080, per D-05)
      imageBuffer = await generateImage({
        text: payload.script,
        width: 1080,
        height: 1080,
        niche: config.nicho,
        instagramHandle: config.instagramHandle,
        imageQuery: payload.imageQuery,
        authorName: identity.authorName,
        avatarPath: identity.avatarPath,
      });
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

    return { url };
  },
});
