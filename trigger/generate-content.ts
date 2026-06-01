// trigger/generate-content.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateContent } from "../src/generation/gemini-client.js";
import { loadActiveStrategy } from "../src/orchestration/strategy-loader.js";
import { pickEditorial } from "../src/orchestration/editorial-planner.js";

/**
 * generate-content — Phase 2 core task.
 *
 * Payload:
 *   clientConfig: unknown — validated via ClientConfigSchema inside the task
 *   recentFormats?: string[] — optional ["image","carousel",...] for diversification hint
 *
 * Returns: GeneratedContent (validated discriminatedUnion)
 *   - format: "image" | "carousel" | "video"
 *   - script (image/video) or slides (carousel)
 *   - caption with CTA
 *   - hashtags (niche-specific, 5–30)
 *
 * Retry: 3 attempts with exponential backoff (1s–10s, randomized)
 * Non-retriable: invalid clientConfig payload (throws AbortTaskRunError)
 */
export const generateContentTask = task({
  id: "generate-content",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    clientConfig: unknown;
    recentFormats?: string[];
  }) => {
    // Validate client config — bad input is NOT retriable
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const client = configResult.data;

    console.log(
      `[generate-content] client=${client.clientId} niche=${client.nicho} lang=${client.idioma}`
    );

    // Fase 1B: se houver estratégia de marca ATIVA para o userId, condiciona a
    // geração a um pilar + etapa de funil + intenção. Sem estratégia ativa (ou
    // parse inválido / sem userId), gera como antes (fallback gracioso).
    let strategyContext;
    if (client.userId) {
      const strategy = await loadActiveStrategy(client.userId);
      if (strategy) {
        const pick = pickEditorial(strategy);
        strategyContext = { strategy, pick };
        console.log(
          `[generate-content] strategy=active pillar="${pick.pillar}" stage=${pick.stage} intent="${pick.intent}"`
        );
      } else {
        console.log("[generate-content] strategy=none (fallback)");
      }
    }

    // generateContent handles JSON parsing and Zod validation internally
    const content = await generateContent(
      client,
      payload.recentFormats,
      strategyContext
    );

    console.log(
      `[generate-content] format=${content.format} hashtags=${content.hashtags.length}`
    );

    return content;
  },
});
