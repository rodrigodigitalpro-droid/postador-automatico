// trigger/refresh-tokens.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, or, isNull, lte, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts } from "../src/db/schema.js";
import { decryptToken, encryptToken } from "../src/crypto/token-crypto.js";
import {
  refreshLongLivedToken,
  refreshThreadsToken,
  REFRESHABLE_PLATFORMS,
} from "../src/orchestration/refresh-token-core.js";
import { getMetaErrorCode } from "../src/publish/error-classifier.js";
// M-209/M-210 — token morto ou prestes a vencer sem renovação vira alerta
// gravado (painel) + e-mail; antes só ia para o log do Trigger.
import { registraAlerta } from "../src/notifications/alert-log.js";

// Renova contas cujo token expira nos próximos N dias (ou sem expiração conhecida).
const REFRESH_WINDOW_DAYS = 10;
/** M-210 — falha transitória com o token a menos de N dias do fim vira alerta. */
const ALERTA_DIAS_RESTANTES = 3;

/**
 * refresh-tokens — Renova os tokens de longa duração do Instagram (Meta) e,
 * desde o M-210, do Threads.
 *
 * Agendada (diariamente às 03:00 UTC). Também disparável manualmente
 * (refreshTokensTask.trigger()).
 *
 * Seleciona contas com platform em REFRESHABLE_PLATFORMS E isActive=true E
 * (tokenExpiresAt IS NULL OU tokenExpiresAt <= now + N dias). Para cada conta:
 *   - decifra o token atual
 *   - Instagram: exchange fb_exchange_token da Meta (precisa de app id/secret)
 *   - Threads: GET graph.threads.net/refresh_access_token (th_refresh_token,
 *     sem app secret; o token precisa ter >24h — a janela de 10 dias garante)
 *   - cifra o novo token e atualiza accessToken + tokenExpiresAt
 *
 * M-210 — POR QUE O THREADS ENTROU: medido em produção (14/09/2026), o lote só
 * filtrava platform='instagram'; o token do Threads (gravado em 23/07, 60d)
 * venceria em 21/09 — e o Threads é a rede com mais entregas do motor. O 190
 * é FATAL no classificador: o alvo viraria 'failed' sem desativar a conta nem
 * avisar. Agora o refresh cobre as duas e o 190 vira alerta.
 *
 * Robustez: try/catch POR conta (uma falha não derruba o lote). Em falha
 * transitória, NÃO invalida a conta (apenas loga — e alerta se o vencimento
 * está a <3 dias). Em 190 (token definitivamente inválido), desativa + alerta.
 *
 * Requer META_APP_ID e META_APP_SECRET para o Instagram. Se ausentes, lança
 * (run vermelho) — mas ANTES renova o que não depende deles (Threads).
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
    const hasMetaCreds = Boolean(metaAppId && metaAppSecret);

    const now = new Date();
    const cutoff = new Date(
      now.getTime() + REFRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );

    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          inArray(socialAccounts.platform, [...REFRESHABLE_PLATFORMS]),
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
      platforms: accounts.map((a) => a.platform),
    });

    let refreshed = 0;
    let failed = 0;
    let skipped = 0;

    for (const account of accounts) {
      try {
        // Decifra o token atual (tolerante a texto puro p/ migração). NÃO logar.
        const currentToken = decryptToken(account.accessToken);

        let result: { accessToken: string; expiresAt: Date };
        if (account.platform === "threads") {
          result = await refreshThreadsToken({ currentToken });
        } else {
          if (!hasMetaCreds) {
            // Sem credenciais do app não há como renovar o Instagram. Conta
            // como pulada aqui; o throw no fim deixa o run VERMELHO.
            skipped++;
            continue;
          }
          result = await refreshLongLivedToken({
            currentToken,
            metaAppId: metaAppId!,
            metaAppSecret: metaAppSecret!,
          });
        }

        await db
          .update(socialAccounts)
          .set({
            accessToken: encryptToken(result.accessToken),
            tokenExpiresAt: result.expiresAt,
          })
          .where(eq(socialAccounts.id, account.id));

        refreshed++;
        logger.info("refresh-tokens: token renovado", {
          socialAccountId: account.id,
          platform: account.platform,
          expiresAt: result.expiresAt.toISOString(),
        });
      } catch (error) {
        // Falha por conta — NÃO derruba o lote.
        const msg = error instanceof Error ? error.message : String(error);
        failed++;

        // Token DEFINITIVAMENTE inválido (Meta code 190: revogado/expirado/
        // senha trocada): renovar nunca mais vai funcionar — desativa a conta
        // para parar de gerar conteúdo impossível de publicar e AVISA o dono
        // (M-209: gravado no painel + e-mail).
        if (getMetaErrorCode(error) === 190) {
          try {
            await db
              .update(socialAccounts)
              .set({ isActive: false })
              .where(eq(socialAccounts.id, account.id));
            logger.error(
              "refresh-tokens: TOKEN INVÁLIDO (190) — conta DESATIVADA, requer reconexão no dashboard",
              { socialAccountId: account.id, platform: account.platform }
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
          await registraAlerta({
            source: "refresh-tokens",
            severity: "error",
            userId: account.userId,
            subject: `Acesso ao ${account.platform} expirou — reconecte no painel`,
            html: `<p>A rede recusou o token do <b>${account.platform}</b> (erro 190) na renovação diária. A conta foi desativada para não acumular falhas; reconecte em <b>Configurações → Conexões</b> para voltar a publicar nessa rede.</p>`,
          });
        } else {
          logger.error(
            "refresh-tokens: falha transitória ao renovar (conta mantida ativa)",
            { socialAccountId: account.id, platform: account.platform, error: msg }
          );
          // M-210 — transitório com o vencimento batendo à porta: avisar
          // ANTES de morrer, não depois (o 190 chega quando já é tarde).
          const restaMs = account.tokenExpiresAt
            ? account.tokenExpiresAt.getTime() - now.getTime()
            : Infinity;
          if (restaMs < ALERTA_DIAS_RESTANTES * 24 * 60 * 60 * 1000) {
            await registraAlerta({
              source: "refresh-tokens",
              severity: "warn",
              userId: account.userId,
              subject: `Acesso ao ${account.platform} vence em breve e não pôde ser renovado`,
              html: `<p>A renovação automática do token do <b>${account.platform}</b> falhou (${msg.slice(0, 160)}) e ele vence em menos de ${ALERTA_DIAS_RESTANTES} dias. Se a próxima tentativa também falhar, reconecte a rede em <b>Configurações → Conexões</b>.</p>`,
            });
          }
        }
      }
    }

    if (!hasMetaCreds) {
      // FALHA ALTA, nunca silenciosa: retornar "sucesso" aqui fazia o run
      // aparecer VERDE no dashboard do Trigger.dev todos os dias enquanto os
      // tokens caminhavam para expirar (~60 dias) sem renovação. Lançar erro
      // deixa o run VERMELHO e visível. (M-210: o Threads já foi renovado
      // acima — ele não depende dessas credenciais.)
      throw new Error(
        "refresh-tokens: META_APP_ID/META_APP_SECRET ausentes no ambiente — " +
          `tokens do Instagram NÃO serão renovados e expirarão (${skipped} pulado(s)). Configure as env vars no Trigger.dev.`
      );
    }

    logger.info("refresh-tokens: concluído", { refreshed, failed, skipped });
    return { refreshed, failed, skipped };
  },
});
