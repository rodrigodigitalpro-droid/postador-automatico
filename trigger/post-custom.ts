// trigger/post-custom.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts } from "../src/db/schema.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { GeneratedContentSchema } from "../src/schemas/generated-content.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import { parseDefaultPlatforms } from "../src/scheduling/schedule-plan.js";
import { detectCtaViolations } from "../src/generation/quality-gate.js";
import { enqueueContentTask } from "./enqueue-content.js";

/**
 * post-custom — POST SOB MEDIDA (M-104b).
 *
 * "Poste ESTE assunto agora": recebe um rascunho de conteúdo JÁ PRONTO e
 * verificado (ex.: uma notícia quente de IA que o fundador aprovou) e o coloca
 * na fila passando pela MESMA produção de mídia do autopilot — inclusive a
 * coerência de imagem por slide (M-103). Diferente do regenerate-for-account,
 * que deixa a IA ESCOLHER o tópico, aqui o tópico E o texto vêm de fora.
 *
 * Sempre entra como 'pending' (forcePending) — nunca auto-publica. O fundador
 * (ou a inspeção pós-run) confere a mídia produzida ANTES de aprovar/publicar.
 * Isto honra a regra anti-invenção: o conteúdo é responsabilidade de quem chama
 * (deve ser fato verificado), e a publicação ainda exige o passo de aprovação.
 *
 * Payload:
 *   socialAccountId: string — conta para a qual gerar (obrigatório)
 *   userId?: string — quando presente, exige que a conta pertença a ele (defesa)
 *   content: unknown — rascunho GeneratedContent válido (image|carousel|video|text)
 *   targetPlatforms?: string[] — redes-alvo; ausente → padrão da conta
 *   scheduledFor?: string — ISO 8601; quando publicar (ausente = assim que aprovar)
 *
 * Returns: { publicationId, format, mediaUrl?, mediaUrls? } — as URLs permitem
 * inspecionar a mídia produzida sem acesso ao banco.
 */
export const postCustomTask = task({
  id: "post-custom",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 2000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    socialAccountId: string;
    /** Dono da conta — OBRIGATÓRIO (defesa: impede postar em conta de outro). */
    userId: string;
    content: unknown;
    targetPlatforms?: string[];
    scheduledFor?: string;
  }) => {
    if (!payload.socialAccountId) {
      throw new AbortTaskRunError("post-custom requer socialAccountId");
    }
    // Autorização OBRIGATÓRIA (não opcional): sem o dono, não posta — fecha o
    // bypass de disparar em conta alheia via API direta.
    if (!payload.userId) {
      throw new AbortTaskRunError("post-custom requer userId (dono da conta)");
    }

    // Valida o rascunho ANTES de tocar na conta/produção (falha barata e clara).
    const parsedContent = GeneratedContentSchema.safeParse(payload.content);
    if (!parsedContent.success) {
      throw new AbortTaskRunError(
        `content (rascunho) inválido: ${parsedContent.error.message}`
      );
    }

    // Trava anti-invenção/CTA desonesta no PRÓPRIO rascunho (mesma checagem do
    // publish): promessa de link-na-bio, entrega por DM, oferta/material
    // inexistente ou URL inventada NÃO entram na fila. O publish re-checa de novo
    // (rede dupla), mas barrar aqui dá erro claro em vez de 'failed' lá na frente.
    const ctaViolations = detectCtaViolations(parsedContent.data);
    if (ctaViolations.length > 0) {
      throw new AbortTaskRunError(
        `content viola a honestidade de CTA (${ctaViolations.join(", ")}) — ` +
          `sem link-na-bio, entrega por DM ou oferta/URL inexistente`
      );
    }

    // scheduledFor, se vier, tem que ser uma data válida (ISO 8601).
    if (payload.scheduledFor && isNaN(new Date(payload.scheduledFor).getTime())) {
      throw new AbortTaskRunError("scheduledFor inválido (esperado ISO 8601)");
    }

    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, payload.socialAccountId))
      .limit(1);

    if (!account) {
      throw new AbortTaskRunError("conta social não encontrada");
    }

    // Defesa em profundidade: a conta TEM que pertencer ao dono informado.
    if (account.userId !== payload.userId) {
      throw new AbortTaskRunError("conta social não pertence ao usuário");
    }

    const { config, skipReason } = accountToClientConfig(account);
    if (!config) {
      throw new AbortTaskRunError(
        `conta inválida para geração: ${skipReason ?? "motivo desconhecido"}`
      );
    }

    const parsed = ClientConfigSchema.safeParse(config);
    if (!parsed.success) {
      throw new AbortTaskRunError(
        `ClientConfig inválido: ${parsed.error.message}`
      );
    }

    // review M-140 — ?.length (não ??): um [] explícito atravessava o nullish
    // e chegava vazio no enqueue (política de trilha e destino divergiam).
    const targetPlatforms = payload.targetPlatforms?.length
      ? payload.targetPlatforms
      : parseDefaultPlatforms(account.defaultPlatforms);

    // Produz + enfileira. providedContent pula a IA; forcePending garante que o
    // post entra como 'pending' (revisão humana antes de publicar).
    const result = await enqueueContentTask.triggerAndWait(
      {
        clientConfig: parsed.data,
        providedContent: parsedContent.data,
        forcePending: true,
        targetPlatforms,
        scheduledFor: payload.scheduledFor,
      },
      // M-150 — mesma fila por conta do autopilot (geração serializada).
      { concurrencyKey: parsed.data.clientId }
    );

    if (!result.ok) {
      logger.error("post-custom: enqueue-content falhou", {
        socialAccountId: account.id,
        error: result.error,
      });
      throw new Error(`enqueue-content falhou: ${JSON.stringify(result.error)}`);
    }

    logger.info("post-custom: post sob medida enfileirado", {
      socialAccountId: account.id,
      userId: account.userId,
      publicationId: result.output.publicationId,
      format: result.output.format,
    });

    return result.output;
  },
});
