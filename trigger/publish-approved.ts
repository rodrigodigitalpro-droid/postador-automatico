// trigger/publish-approved.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, or, isNull, lte } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts } from "../src/db/schema.js";
import { MetaApiClient } from "../src/publish/meta-client.js";
import { publishApprovedPublication } from "../src/orchestration/publish-approved-core.js";
import { decryptToken } from "../src/crypto/token-crypto.js";

const BATCH_LIMIT = 20;

/**
 * publish-approved — Fluxo SaaS: publica itens aprovados no Instagram.
 *
 * Agendada (a cada 10 min). Também pode ser disparada manualmente
 * (publishApprovedTask.trigger()).
 *
 * Seleciona publicações com status='approved' E (scheduledFor IS NULL OU
 * scheduledFor <= now()), limitadas a um lote. Para cada uma: busca a conta
 * social (platformAccountId + accessToken vindos do BANCO, não de env var),
 * publica conforme o formato e atualiza o status:
 *   - sucesso → status='published', platformMediaId, publishedAt=now()
 *   - falha   → status='failed', failureReason (sem derrubar o lote)
 *
 * O accessToken NUNCA é logado.
 *
 * Returns: { published, failed }
 */
export const publishApprovedTask = schedules.task({
  id: "publish-approved",
  cron: "*/10 * * * *",
  run: async () => {
    const now = new Date();

    // Selecionar lote de aprovados elegíveis.
    const approved = await db
      .select()
      .from(publications)
      .where(
        and(
          eq(publications.status, "approved"),
          or(
            isNull(publications.scheduledFor),
            lte(publications.scheduledFor, now)
          )
        )
      )
      .limit(BATCH_LIMIT);

    logger.info("publish-approved: lote selecionado", {
      count: approved.length,
    });

    let published = 0;
    let failed = 0;

    for (const pub of approved) {
      try {
        // Buscar conta social (token + pageId vêm do banco).
        const [account] = await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, pub.socialAccountId))
          .limit(1);

        if (!account) {
          throw new Error(
            `conta social ${pub.socialAccountId} não encontrada`
          );
        }

        // Token do banco — cifrado em repouso. Decifra antes de usar
        // (tolerante a texto puro p/ migração). NÃO logar o token.
        const token = decryptToken(account.accessToken);
        const client = new MetaApiClient(account.platformAccountId, token);

        const mediaId = await publishApprovedPublication(pub, client);

        await db
          .update(publications)
          .set({
            status: "published",
            platformMediaId: mediaId,
            publishedAt: new Date(),
            failureReason: null,
          })
          .where(eq(publications.id, pub.id));

        published++;
        logger.info("publish-approved: publicado", {
          publicationId: pub.id,
          format: pub.format,
          platformMediaId: mediaId,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        failed++;
        logger.error("publish-approved: falha ao publicar", {
          publicationId: pub.id,
          format: pub.format,
          error: msg,
        });

        // Marcar como falha sem derrubar o lote.
        try {
          await db
            .update(publications)
            .set({ status: "failed", failureReason: msg })
            .where(eq(publications.id, pub.id));
        } catch (updateError) {
          logger.error("publish-approved: falha ao gravar status 'failed'", {
            publicationId: pub.id,
            error:
              updateError instanceof Error
                ? updateError.message
                : String(updateError),
          });
        }
      }
    }

    logger.info("publish-approved: concluído", { published, failed });
    return { published, failed };
  },
});
