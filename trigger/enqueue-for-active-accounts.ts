// trigger/enqueue-for-active-accounts.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, ne, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, subscriptions } from "../src/db/schema.js";
import { hasActiveAccess } from "../src/billing/access.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import {
  isScheduledDay,
  planPublishTimes,
  parseDefaultPlatforms,
} from "../src/scheduling/schedule-plan.js";
import { pickNextFormat } from "../src/generation/format-rotation.js";
import { enqueueContentTask } from "./enqueue-content.js";

/** Quantos formatos recentes buscar por conta para diversificar a geração. */
const RECENT_FORMATS_LIMIT = 6;

/**
 * M-69 — kill-switch do rodízio de formato. Default LIGADO: o autopilot DECIDE
 * o formato por post (rodízio que garante reels ~1/3), em vez de deixar a IA
 * escolher (que puxava tudo pra carrossel). Desligar (FORMAT_ROTATION=off) volta
 * ao comportamento antigo: hint mole de recentFormats, formato escolhido pela IA.
 */
const FORMAT_ROTATION_ON = !["off", "0", "false"].includes(
  (process.env.FORMAT_ROTATION ?? "").toLowerCase()
);

/**
 * enqueue-for-active-accounts — Orquestração MULTIUSUÁRIO (autopilot).
 *
 * Agendada (diariamente às 09:00 UTC). Também disparável manualmente
 * (enqueueForActiveAccountsTask.trigger()).
 *
 * Lê todas as contas sociais com isActive=true, mapeia cada uma para um
 * ClientConfig (via accountToClientConfig — função pura), valida com
 * ClientConfigSchema e dispara enqueue-content por conta. Erros são isolados
 * POR CONTA: uma conta inválida ou que falhe ao disparar não aborta o lote.
 *
 * scheduledFor: PREENCHIDO por horário (v4.3). planPublishTimes (src/scheduling)
 * calcula os horários do dia da conta — fixos do usuário OU picos do nicho ×
 * postsPerDay — e dispara 1 enqueue-content por horário com scheduledFor (ISO).
 * O publish-approved (a cada 10 min) só publica quando scheduledFor <= agora, o
 * que alimenta a seção "Próximos" do dashboard e o calendário. Posts SEM
 * scheduledFor (ex.: "Gerar agora" manual, texto puro do Threads) saem no
 * próximo ciclo.
 *
 * Segurança: o accessToken NUNCA é lido nem logado aqui; o bloco instagram do
 * ClientConfig é sintético (ver account-to-config.ts).
 *
 * Returns: { accountsProcessed, enqueued, skipped }
 */
export const enqueueForActiveAccountsTask = schedules.task({
  id: "enqueue-for-active-accounts",
  cron: "0 9 * * *",
  run: async () => {
    // v4.2: só contas INSTAGRAM geram conteúdo (a publicação multiplataforma
    // acontece no fan-out do publish-approved; conexões threads/youtube são
    // DESTINOS, não fontes de geração).
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram")
        )
      );

    logger.info("enqueue-for-active-accounts: contas ativas selecionadas", {
      accountsProcessed: accounts.length,
    });

    // ── PAYWALL (W-26): só gera para usuários com plano ATIVO ou trial válido.
    // "Pausar e preservar": contas de quem não tem plano são puladas (não
    // geram), mas seguem conectadas — retomam quando o dono assinar.
    const now = new Date();
    const ownerIds = [...new Set(accounts.map((a) => a.userId))];
    const subs = ownerIds.length
      ? await db
          .select({
            userId: subscriptions.userId,
            status: subscriptions.status,
            trialEndsAt: subscriptions.trialEndsAt,
          })
          .from(subscriptions)
          .where(inArray(subscriptions.userId, ownerIds))
      : [];
    const entitled = new Set(
      subs.filter((s) => hasActiveAccess(s, now)).map((s) => s.userId)
    );

    let enqueued = 0;
    let skipped = 0;
    let skippedNoPlan = 0;

    for (const account of accounts) {
      try {
        // PAYWALL: sem plano ativo → não gera (conta preservada).
        if (!entitled.has(account.userId)) {
          skippedNoPlan++;
          logger.info("enqueue-for-active-accounts: pulada (sem plano ativo)", {
            socialAccountId: account.id,
          });
          continue;
        }

        // v4.3 AGENDA: hoje é dia de publicar para esta conta?
        if (!isScheduledDay(account.scheduleDays)) {
          skipped++;
          logger.info("enqueue-for-active-accounts: fora dos dias da agenda", {
            socialAccountId: account.id,
          });
          continue;
        }

        const { config, skipReason } = accountToClientConfig(account);

        if (!config) {
          skipped++;
          logger.warn("enqueue-for-active-accounts: conta pulada", {
            socialAccountId: account.id,
            reason: skipReason,
          });
          continue;
        }

        // Validação final do contrato antes de disparar.
        const parsed = ClientConfigSchema.safeParse(config);
        if (!parsed.success) {
          skipped++;
          logger.warn(
            "enqueue-for-active-accounts: ClientConfig inválido, conta pulada",
            {
              socialAccountId: account.id,
              error: parsed.error.message,
            }
          );
          continue;
        }

        // recentFormats: memória do rodízio M-69. Só VISUAIS (image/carousel/
        // reel) — o texto puro do Threads é outra lane (alta cadência) e, se
        // entrasse aqui, enchia a janela de 6 e o rodízio visual ficava cego ao
        // histórico real (caía sempre em carrossel, reel nunca saía — bug 2026-06-26).
        const recent = await db
          .select({ format: publications.format })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              ne(publications.format, "text")
            )
          )
          .orderBy(desc(publications.createdAt))
          .limit(RECENT_FORMATS_LIMIT);
        const recentFormats = recent.map((r) => r.format);
        // M-69 — rodízio: histórico em ordem antiga→nova (a query vem nova→antiga).
        // Avança DENTRO do dia (cada post gerado entra no histórico) pra os N
        // horários do dia também se alternarem, não só dia-a-dia.
        const rotationHistory = [...recentFormats].reverse();

        // v4.3 AGENDA: horários do dia — fixos do usuário OU picos do nicho
        // (postsPerDay janelas). 1 post gerado POR HORÁRIO.
        const publishTimes = planPublishTimes({
          niche: account.nicho ?? "",
          scheduleTimes: account.scheduleTimes,
          postsPerDay: account.postsPerDay ?? 1,
        });
        if (publishTimes.length === 0) {
          skipped++;
          logger.warn(
            "enqueue-for-active-accounts: nenhum horário viável hoje",
            { socialAccountId: account.id }
          );
          continue;
        }

        // v4.3 — redes-padrão do autopilot (seleção automática por post).
        const targetPlatforms = parseDefaultPlatforms(account.defaultPlatforms);

        for (const scheduledFor of publishTimes) {
          // M-69 — decide o formato deste post (rodízio que garante reels) e
          // avança o histórico local pra o próximo horário do dia se alternar.
          let forceFormat: string | undefined;
          if (FORMAT_ROTATION_ON) {
            forceFormat = pickNextFormat(rotationHistory);
            rotationHistory.push(forceFormat === "video" ? "reel" : forceFormat);
          }

          await enqueueContentTask.trigger({
            clientConfig: parsed.data,
            recentFormats,
            scheduledFor: scheduledFor.toISOString(),
            targetPlatforms,
            forceFormat,
          });
          enqueued++;
          logger.info("enqueue-for-active-accounts: conteúdo enfileirado", {
            socialAccountId: account.id,
            clientId: parsed.data.clientId,
            userId: parsed.data.userId,
            scheduledFor: scheduledFor.toISOString(),
            targetPlatforms,
            forceFormat: forceFormat ?? "(ia escolhe)",
          });
        }
      } catch (error) {
        skipped++;
        logger.error("enqueue-for-active-accounts: falha ao processar conta", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const result = {
      accountsProcessed: accounts.length,
      enqueued,
      skipped,
      skippedNoPlan,
    };
    logger.info("enqueue-for-active-accounts: concluído", result);
    return result;
  },
});
