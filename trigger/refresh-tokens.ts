// trigger/refresh-tokens.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, or, isNull, lte } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts } from "../src/db/schema.js";
import { decryptToken, encryptToken } from "../src/crypto/token-crypto.js";
import { refreshLongLivedToken } from "../src/orchestration/refresh-token-core.js";
import { getMetaErrorCode } from "../src/publish/error-classifier.js";

// Renova contas cujo token expira nos próximos N dias (ou sem expiração conhecida).
const REFRESH_WINDOW_DAYS = 10;

/**
 * refresh-tokens — Renova os tokens de longa duração do Instagram (Meta).
 *
 * Agendada (diariamente às 03:00 UTC). Também disparável manualmente
 * (refreshTokensTask.trigger()).
 *
 * Seleciona contas com platform='instagram' E isActive=true E
 * (tokenExpiresAt IS NULL OU tokenExpiresAt <= now + N dias). Para cada conta:
 *   - decifra o token atual
 *   - chama o exchange fb_exchange_token da Meta (token de longa duração)
 *   - cifra o novo token e atualiza accessToken + tokenExpiresAt
 *
 * Robustez: try/catch POR conta (uma falha não derruba o lote). Em falha, NÃO
 * invalida a conta automaticamente (apenas loga) — desativar é decisão futura.
 *
 * Requer META_APP_ID e META_APP_SECRET. Se ausentes, loga e sai sem erro fatal.
 * O accessToken NUNCA é logado.
 *
 * Returns: { refreshed, failed, skipped }
 */
export const refreshTokensTask = schedules.task({
  id: "refresh-tokens",
  cron: "0 3 * * *",
  run: async () => {
    const metaAppId = process.env.META_APP_ID;
    const metaAppSecret = process.env.META_APP_SECRET;

    if (!metaAppId || !metaAppSecret) {
      // FALHA ALTA, nunca silenciosa: retornar "sucesso" aqui fazia o run
      // aparecer VERDE no dashboard do Trigger.dev todos os dias enquanto os
      // tokens caminhavam para expirar (~60 dias) sem renovação. Lançar erro
      // deixa o run VERMELHO e visível.
      throw new Error(
        "refresh-tokens: META_APP_ID/META_APP_SECRET ausentes no ambiente — " +
          "tokens NÃO serão renovados e expirarão. Configure as env vars no Trigger.dev."
      );
    }

    const now = new Date();
    const cutoff = new Date(
      now.getTime() + REFRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );

    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.platform, "instagram"),
          eq(socialAccounts.isActive, true),
          or(
            isNull(socialAccounts.tokenExpiresAt),
            lte(socialAccounts.tokenExpiresAt, cutoff)
          )
        )
      );

    logger.info("refresh-tokens: lote selecionado", {
      count: accounts.length,
      windowDays: REFRESH_WINDOW_DAYS,
    });

    let refreshed = 0;
    let failed = 0;
    let skipped = 0;

    for (const account of accounts) {
      try {
        // Decifra o token atual (tolerante a texto puro p/ migração). NÃO logar.
        const currentToken = decryptToken(account.accessToken);

        const { accessToken, expiresAt } = await refreshLongLivedToken({
          currentToken,
          metaAppId,
          metaAppSecret,
        });

        await db
          .update(socialAccounts)
          .set({
            accessToken: encryptToken(accessToken),
            tokenExpiresAt: expiresAt,
          })
          .where(eq(socialAccounts.id, account.id));

        refreshed++;
        logger.info("refresh-tokens: token renovado", {
          socialAccountId: account.id,
          expiresAt: expiresAt.toISOString(),
        });
      } catch (error) {
        // Falha por conta — NÃO derruba o lote.
        const msg = error instanceof Error ? error.message : String(error);
        failed++;

        // Token DEFINITIVAMENTE inválido (Meta code 190: revogado/expirado/
        // senha trocada): renovar nunca mais vai funcionar — desativa a conta
        // para parar de gerar conteúdo impossível de publicar. A próxima
        // tentativa de publicação falharia de qualquer forma e o e-mail de
        // falha avisaria o dono; desativar aqui antecipa e economiza geração.
        if (getMetaErrorCode(error) === 190) {
          try {
            await db
              .update(socialAccounts)
              .set({ isActive: false })
              .where(eq(socialAccounts.id, account.id));
            logger.error(
              "refresh-tokens: TOKEN INVÁLIDO (190) — conta DESATIVADA, requer reconexão no dashboard",
              { socialAccountId: account.id }
            );
          } catch (deactivateErr) {
            logger.error("refresh-tokens: falha ao desativar conta", {
              socialAccountId: account.id,
              error:
                deactivateErr instanceof Error
                  ? deactivateErr.message
                  : String(deactivateErr),
            });
          }
        } else {
          logger.error(
            "refresh-tokens: falha transitória ao renovar (conta mantida ativa)",
            { socialAccountId: account.id, error: msg }
          );
        }
      }
    }

    logger.info("refresh-tokens: concluído", { refreshed, failed, skipped });
    return { refreshed, failed, skipped };
  },
});
