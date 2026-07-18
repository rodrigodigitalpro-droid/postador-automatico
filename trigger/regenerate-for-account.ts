// trigger/regenerate-for-account.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts } from "../src/db/schema.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import { parseDefaultPlatforms } from "../src/scheduling/schedule-plan.js";
import { enqueueContentTask } from "./enqueue-content.js";

/** Quantos formatos recentes considerar para diversificar a geração. */
const RECENT_FORMATS_LIMIT = 5;

/**
 * regenerate-for-account — botão "Regenerar" do painel (W-34).
 *
 * O painel (web) NÃO tem o SDK do Trigger nem a lógica de montar o ClientConfig
 * (que mora no motor, lê o schema e os defaults). Então o painel dispara ESTA
 * task via REST API com um payload mínimo — `{ socialAccountId }` — e a task:
 *   1. carrega a conta, valida o dono (defesa em profundidade),
 *   2. monta o ClientConfig (accountToClientConfig — a MESMA função do cron),
 *   3. dispara `enqueue-content` SEM scheduledFor → gera UM post novo agora
 *      (entra na fila com o status do modo autopilot da conta).
 *
 * É de propósito "fire-and-forget": dispara o enqueue e retorna. O post novo
 * aparece na fila pelo refresh automático do dashboard (~1 min depois).
 *
 * O paywall e o limite mensal de regenerações já são checados no painel antes
 * de chamar esta task (a action requestRegeneration).
 *
 * Payload:
 *   socialAccountId: string — conta para a qual gerar (obrigatório)
 *   userId?: string — quando presente, exige que a conta pertença a ele
 *
 * Returns: { enqueued: true; runId: string }
 */
export const regenerateForAccountTask = task({
  id: "regenerate-for-account",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 2000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    socialAccountId: string;
    userId?: string;
    /** W-36 — quando presente, REESCREVE este post (in-place) em vez de criar outro. */
    publicationId?: string;
    /** W-39 — geração sob demanda: força 'pending' (não auto-publica). */
    forcePending?: boolean;
    /** M-69/M-74 — força o formato ("image"|"carousel"|"video"). Usado pra
     *  "gerar reel agora" (ex.: testar a voz clonada do LMNT). */
    forceFormat?: string;
  }) => {
    if (!payload.socialAccountId) {
      throw new AbortTaskRunError(
        "regenerate-for-account requer socialAccountId"
      );
    }

    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, payload.socialAccountId))
      .limit(1);

    if (!account) {
      throw new AbortTaskRunError("conta social não encontrada");
    }

    // Defesa em profundidade: se o chamador informou o dono, a conta tem que ser dele.
    if (payload.userId && account.userId !== payload.userId) {
      throw new AbortTaskRunError("conta social não pertence ao usuário");
    }

    // AUD-F8 (b) — o painel SEMPRE manda userId; sua ausência desliga as defesas
    // de dono (na conta acima e na publication abaixo). Não quebramos compat
    // tornando-o obrigatório (risco), mas avisamos claramente para a chamada
    // suspeita aparecer no log.
    if (!payload.userId) {
      logger.warn(
        "regenerate-for-account: chamada sem userId — defesa de dono desabilitada",
        { socialAccountId: payload.socialAccountId }
      );
    }

    // AUD-F8 (a) — regeneração IN-PLACE (publicationId presente): valida que a
    // publication EXISTE e pertence ao dono ANTES de disparar o enqueue. Sem
    // isso, um id inexistente/deletado disparava geração ÓRFÃ (o UPDATE do
    // enqueue-content não casaria nenhuma linha, mas a mídia já teria sido
    // gerada e gasta). Fail-fast com erro claro.
    if (payload.publicationId) {
      const [pub] = await db
        .select({ id: publications.id, userId: publications.userId })
        .from(publications)
        .where(eq(publications.id, payload.publicationId))
        .limit(1);
      if (!pub) {
        logger.error(
          "regenerate-for-account: publication inexistente — abortando (evita geração órfã)",
          { publicationId: payload.publicationId, socialAccountId: account.id }
        );
        throw new AbortTaskRunError("publicação a regenerar não encontrada");
      }
      // Defesa de dono na própria publication (independe da conta): quando o
      // chamador informou userId, a publication tem que ser dele.
      if (payload.userId && pub.userId !== payload.userId) {
        logger.error(
          "regenerate-for-account: publication não pertence ao usuário — abortando",
          { publicationId: payload.publicationId, userId: payload.userId }
        );
        throw new AbortTaskRunError("publicação não pertence ao usuário");
      }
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

    // recentFormats: hint de diversificação (últimas publicações da conta) —
    // mesmo critério do cron, para o post regenerado não repetir o formato.
    const recent = await db
      .select({ format: publications.format })
      .from(publications)
      .where(eq(publications.socialAccountId, account.id))
      .orderBy(desc(publications.createdAt))
      .limit(RECENT_FORMATS_LIMIT);
    const recentFormats = recent.map((r) => r.format);

    const targetPlatforms = parseDefaultPlatforms(account.defaultPlatforms);

    // Dispara UMA geração imediata. Sem scheduledFor: o post entra na fila
    // agora (status decidido pelo modo autopilot dentro do enqueue-content).
    // W-36 — com publicationId, reescreve o MESMO post (in-place). Usamos
    // triggerAndWait pra saber se a geração falhou e, nesse caso, destravar o
    // card (status volta de 'regenerating' pra 'pending', conteúdo antigo intacto).
    const result = await enqueueContentTask.triggerAndWait(
      {
        clientConfig: parsed.data,
        recentFormats,
        targetPlatforms,
        replacePublicationId: payload.publicationId,
        forcePending: payload.forcePending,
        forceFormat: payload.forceFormat,
      },
      // M-150 — mesma fila por conta (o regenerar não corre com o autopilot).
      { concurrencyKey: parsed.data.clientId }
    );

    if (!result.ok) {
      logger.error("regenerate-for-account: enqueue-content falhou", {
        socialAccountId: account.id,
        error: result.error,
      });
      if (payload.publicationId) {
        // Defesa em profundidade: filtra também pelo dono quando informado.
        await db
          .update(publications)
          .set({ status: "pending", updatedAt: new Date() })
          .where(
            payload.userId
              ? and(
                  eq(publications.id, payload.publicationId),
                  eq(publications.userId, payload.userId)
                )
              : eq(publications.id, payload.publicationId)
          );
      }
      throw new Error(`enqueue-content falhou: ${JSON.stringify(result.error)}`);
    }

    logger.info("regenerate-for-account: regeneração concluída", {
      socialAccountId: account.id,
      userId: account.userId,
      publicationId: payload.publicationId ?? null,
    });

    return { enqueued: true as const };
  },
});
