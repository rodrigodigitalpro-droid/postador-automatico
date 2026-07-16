// trigger/collect-insights.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, isNull, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  publications,
  socialAccounts,
  publicationTargets,
  followerSnapshots,
  users,
} from "../src/db/schema.js";
import { fetchYouTubeComplianceStatuses } from "../src/publish/youtube-client.js";
import { sendEmail } from "../src/notifications/resend.js";
import {
  fetchMediaInsights,
  computeEngagementRate,
  fetchFollowersCount,
} from "../src/intelligence/post-insights.js";
import {
  fetchThreadsMetrics,
  fetchThreadsFollowersCount,
  ThreadsInsightsScopeError,
} from "../src/intelligence/threads-insights.js";
import { decryptToken } from "../src/crypto/token-crypto.js";

const BATCH_LIMIT = 40;
/** Janela de coleta: posts publicados nos últimos N dias (engajamento ainda cresce). */
const COLLECT_WINDOW_DAYS = 30;

/**
 * collect-insights — Fase 3: coleta métricas de performance das publicações.
 *
 * Agendada (a cada 6h). Também disparável manualmente.
 *
 * INSTAGRAM: publicações status='published' COM platformMediaId, publicadas nos
 * últimos 30 dias → atualiza reach/likes/comments/saves/shares + engagementRate
 * + permalink (M-110).
 * THREADS (M-110): alvos 'threads' publicados com media id em publication_targets
 * cujo post-pai ainda não tem métricas → mapeia views/likes/replies/reposts+
 * quotes pras MESMAS colunas + permalink. Mesma janela/limite do IG.
 * Erros são isolados POR ITEM (uma falha não derruba o lote). O token é lido do
 * banco (cifrado em repouso) e NUNCA é logado.
 *
 * Returns: { collected, failed, threadsCollected, threadsFailed,
 *            threadsScopeDenied, followersTracked }
 */
export const collectInsightsTask = schedules.task({
  id: "collect-insights",
  cron: "0 */6 * * *",
  run: async () => {
    const cutoff = new Date(
      Date.now() - COLLECT_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );

    const rows = await db
      .select()
      .from(publications)
      .where(
        and(
          eq(publications.status, "published"),
          isNotNull(publications.platformMediaId),
          gte(publications.publishedAt, cutoff)
        )
      )
      .orderBy(desc(publications.publishedAt))
      .limit(BATCH_LIMIT);

    logger.info("collect-insights: lote selecionado", { count: rows.length });

    let collected = 0;
    let failed = 0;

    for (const pub of rows) {
      try {
        const [account] = await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, pub.socialAccountId))
          .limit(1);

        if (!account) {
          throw new Error(`conta social ${pub.socialAccountId} não encontrada`);
        }
        // M-117 — conta desconectada (soft): sem credenciais, não há o que
        // coletar; pula em silêncio (o post e o histórico continuam guardados).
        if (!account.isActive || !account.accessToken) {
          continue;
        }

        const token = decryptToken(account.accessToken);
        const metrics = await fetchMediaInsights(pub.platformMediaId!, token);
        const engagementRate = computeEngagementRate(metrics);

        await db
          .update(publications)
          .set({
            reach: metrics.reach,
            // M-68 #8 — 'impressions' foi DEPRECIADO pela Meta na Graph API v22
            // para mídia, então metrics.impressions é SEMPRE null. Não gravamos
            // mais — e AUD-F5 REMOVEU a coluna do schema (DROP em drizzle/0008).
            likes: metrics.likes,
            comments: metrics.comments,
            saves: metrics.saves,
            shares: metrics.shares,
            engagementRate,
            // M-110 #permalink — link real do post no IG, coletado de graça no
            // mesmo GET de campos. Só sobrescreve se veio (?? mantém o anterior).
            permalink: metrics.permalink ?? pub.permalink,
            metricsCollectedAt: new Date(),
          })
          .where(eq(publications.id, pub.id));

        collected++;
        logger.info("collect-insights: métricas coletadas", {
          publicationId: pub.id,
          reach: metrics.reach,
          engagementRate,
        });
      } catch (error) {
        failed++;
        logger.error("collect-insights: falha ao coletar", {
          publicationId: pub.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // ── M-110 #threads-metrics: coleta de métricas dos posts do THREADS ──
    // O Threads é a rede MAIS usada da conta, mas até agora não alimentava o
    // loop de aprendizado (o loop acima só cobre o Instagram, via
    // publications.platformMediaId = id do IG). O id do post do Threads vive em
    // publication_targets.platformMediaId (persistido no publish-approved).
    //
    // Seleciona alvos Threads PUBLICADOS, com media id, cujo POST-PAI ainda não
    // teve métricas coletadas (metricsCollectedAt IS NULL) e foi publicado na
    // janela. Mesmos limites/janela do IG. Erros isolados POR ITEM. O token do
    // Threads é lido da conta 'threads' ATIVA do dono (mesma resolução do
    // publish-approved), decifrado na hora e NUNCA logado.
    let threadsCollected = 0;
    let threadsFailed = 0;
    let threadsScopeDenied = 0;
    try {
      const threadsRows = await db
        .select({
          publicationId: publicationTargets.publicationId,
          threadsMediaId: publicationTargets.platformMediaId,
          userId: publications.userId,
          permalink: publications.permalink,
        })
        .from(publicationTargets)
        .innerJoin(
          publications,
          eq(publicationTargets.publicationId, publications.id)
        )
        .where(
          and(
            eq(publicationTargets.platform, "threads"),
            eq(publicationTargets.status, "published"),
            isNotNull(publicationTargets.platformMediaId),
            // M-110 (fix de review) — SÓ posts Threads-ONLY (sem âncora do IG):
            // num post multi-rede o loop do IG coleta e carimba primeiro, e as
            // colunas de métrica são um conjunto só — Threads escreveria por
            // cima (ou nunca rodaria, com o filtro antigo por metricsCollectedAt,
            // perdendo as métricas do Threads PRA SEMPRE). Multi-rede → métricas
            // do IG mandam (documentado; por-rede exigiria colunas próprias).
            // E SEM filtro de "já coletado": igual ao IG, re-coleta a cada run
            // na janela de 30d — engajamento cresce nas primeiras 48h.
            isNull(publications.platformMediaId),
            gte(publications.publishedAt, cutoff)
          )
        )
        .orderBy(desc(publications.publishedAt))
        .limit(BATCH_LIMIT);

      logger.info("collect-insights: lote Threads selecionado", {
        count: threadsRows.length,
      });

      // Cache do token da conta Threads por usuário (evita decifrar/consultar a
      // mesma conta N vezes). null = usuário sem conta Threads ativa conectada.
      const threadsTokenByUser = new Map<string, string | null>();

      for (const t of threadsRows) {
        try {
          let token = threadsTokenByUser.get(t.userId);
          if (token === undefined) {
            const [account] = await db
              .select()
              .from(socialAccounts)
              .where(
                and(
                  eq(socialAccounts.userId, t.userId),
                  eq(socialAccounts.platform, "threads"),
                  eq(socialAccounts.isActive, true)
                )
              )
              .limit(1);
            token = account ? decryptToken(account.accessToken) : null;
            threadsTokenByUser.set(t.userId, token);
          }
          if (!token) {
            // Conta Threads não conectada/ativa: não é falha coletável (nada a
            // buscar). Loga leve e segue — não conta como falha de coleta.
            logger.warn(
              "collect-insights: sem conta Threads ativa para o post — pulando",
              { publicationId: t.publicationId }
            );
            continue;
          }

          const metrics = await fetchThreadsMetrics(t.threadsMediaId!, token);
          const engagementRate = computeEngagementRate(metrics);

          await db
            .update(publications)
            .set({
              reach: metrics.reach,
              likes: metrics.likes,
              comments: metrics.comments,
              // Threads não tem "saves"; shares = reposts+quotes (ver
              // threads-insights). saves fica null (não sobrescreve com 0 falso).
              saves: metrics.saves,
              shares: metrics.shares,
              engagementRate,
              // M-110 #permalink — link do post no Threads (mesmo GET de campos).
              permalink: metrics.permalink ?? t.permalink,
              metricsCollectedAt: new Date(),
            })
            .where(eq(publications.id, t.publicationId));

          threadsCollected++;
          logger.info("collect-insights: métricas do Threads coletadas", {
            publicationId: t.publicationId,
            reach: metrics.reach,
            engagementRate,
          });
        } catch (error) {
          // Escopo threads_manage_insights ausente: caso ACIONÁVEL. Loga claro
          // (dono precisa reconectar o Threads) e NÃO carimba metricsCollectedAt
          // — assim o post é re-tentado após a reconexão.
          if (error instanceof ThreadsInsightsScopeError) {
            threadsScopeDenied++;
            logger.warn(
              "collect-insights: Threads negou métricas por permissão — dono precisa RECONECTAR o Threads (escopo threads_manage_insights)",
              { publicationId: t.publicationId }
            );
            continue;
          }
          threadsFailed++;
          logger.error("collect-insights: falha ao coletar métricas do Threads", {
            publicationId: t.publicationId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    } catch (err) {
      // Falha da VARREDURA inteira (ex.: query) não pode derrubar o cron.
      logger.error("collect-insights: varredura de métricas do Threads falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── M-139: BLOQUEIO pós-publicação no YouTube (Content ID) ──
    // Caso real (2026-07-15): 2 de 3 Shorts publicados foram bloqueados no
    // mundo todo por claim na trilha e o Postador achava que tinha publicado.
    // A cada run: videos.list (1 chamada por dono, até 50 vídeos) nos Shorts
    // 'published' da janela; bloqueado → target vira 'failed' com motivo
    // (aparece no "Publicado em X de Y" do painel) + e-mail ao dono. Marcado
    // como failed, o alvo sai do filtro e não é re-checado (idempotente).
    let youtubeChecked = 0;
    let youtubeBlocked = 0;
    try {
      const ytTargets = await db
        .select({
          targetId: publicationTargets.id,
          publicationId: publicationTargets.publicationId,
          videoId: publicationTargets.platformMediaId,
          userId: publications.userId,
        })
        .from(publicationTargets)
        .innerJoin(
          publications,
          eq(publicationTargets.publicationId, publications.id)
        )
        .where(
          and(
            eq(publicationTargets.platform, "youtube"),
            eq(publicationTargets.status, "published"),
            isNotNull(publicationTargets.platformMediaId),
            gte(publicationTargets.publishedAt, cutoff)
          )
        )
        // review M-139 — mais recente primeiro: com LIMIT, são os Shorts novos
        // (onde claims surgem) que entram na varredura.
        .orderBy(desc(publicationTargets.publishedAt))
        .limit(BATCH_LIMIT);

      const byUser = new Map<string, typeof ytTargets>();
      for (const t of ytTargets) {
        const list = byUser.get(t.userId) ?? [];
        list.push(t);
        byUser.set(t.userId, list);
      }

      for (const [userId, targets] of byUser) {
        try {
          const [ytAccount] = await db
            .select({ refreshToken: socialAccounts.refreshToken })
            .from(socialAccounts)
            .where(
              and(
                eq(socialAccounts.userId, userId),
                eq(socialAccounts.platform, "youtube"),
                eq(socialAccounts.isActive, true)
              )
            )
            .limit(1);
          if (!ytAccount?.refreshToken) {
            logger.warn(
              "collect-insights: M-139 — dono com Shorts publicados mas SEM canal YouTube ativo/refresh token (verificação pulada)",
              { userId }
            );
            continue;
          }
          const refresh = decryptToken(ytAccount.refreshToken);
          const statuses = await fetchYouTubeComplianceStatuses(
            targets.map((t) => t.videoId as string),
            refresh
          );
          youtubeChecked += statuses.length;

          const blockedNow: string[] = [];
          for (const s of statuses) {
            if (!s.blocked) continue;
            const target = targets.find((t) => t.videoId === s.videoId);
            if (!target) continue;
            youtubeBlocked++;
            await db
              .update(publicationTargets)
              .set({
                status: "failed",
                failureReason: `Bloqueado PÓS-publicação pelo YouTube: ${s.reason}`,
              })
              .where(eq(publicationTargets.id, target.targetId));
            blockedNow.push(`vídeo ${s.videoId}: ${s.reason}`);
            logger.error(
              "collect-insights: M-139 — Short BLOQUEADO pós-publicação (Content ID)",
              {
                publicationId: target.publicationId,
                videoId: s.videoId,
                reason: s.reason,
              }
            );
          }

          // Alerta o dono por e-mail (best-effort; nunca derruba a coleta).
          if (blockedNow.length > 0) {
            const apiKey = process.env.RESEND_API_KEY;
            const [owner] = await db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, userId))
              .limit(1);
            if (apiKey && owner?.email) {
              await sendEmail(apiKey, {
                to: owner.email,
                subject: `⚠️ Postador: ${blockedNow.length} Short(s) bloqueado(s) pelo YouTube`,
                html:
                  `<div style="font-family:sans-serif;font-size:14px;color:#111">` +
                  `<p>O YouTube bloqueou Short(s) publicados (Content ID — em geral, música reivindicada):</p>` +
                  `<ul>${blockedNow.map((b) => `<li>${b}</li>`).join("")}</ul>` +
                  `<p>O status no painel foi atualizado para "falhou" nessas redes. ` +
                  `Você pode contestar a claim no YouTube Studio com o certificado da licença da faixa.</p></div>`,
              }).catch((e) => {
                logger.warn(
                  "collect-insights: M-139 — e-mail de bloqueio falhou (segue)",
                  { error: e instanceof Error ? e.message : String(e) }
                );
              });
            }
          }
        } catch (err) {
          logger.warn(
            "collect-insights: M-139 — verificação do YouTube falhou pra um dono (segue)",
            { error: err instanceof Error ? err.message : String(err) }
          );
        }
      }
    } catch (err) {
      logger.error("collect-insights: varredura de bloqueio do YouTube falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── v4.5 (M-40): snapshot diário de seguidores por conta ativa ──
    // 1 chamada leve por conta; uniqueIndex (conta, dia) torna idempotente
    // entre as execuções de 6h. Falha por conta não derruba a task.
    // M-135: agora TAMBÉM as contas do Threads (a melhoria contínua do texto
    // mira seguidores; sem snapshot não há como medir o salto pós-post).
    let followersTracked = 0;
    const today = new Date().toISOString().slice(0, 10);
    try {
      const accounts = await db
        .select()
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.isActive, true),
            inArray(socialAccounts.platform, ["instagram", "threads"])
          )
        );
      for (const account of accounts) {
        try {
          const token = decryptToken(account.accessToken);
          const followers =
            account.platform === "threads"
              ? await fetchThreadsFollowersCount(
                  account.platformAccountId,
                  token
                )
              : await fetchFollowersCount(account.platformAccountId, token);
          if (followers !== null) {
            await db
              .insert(followerSnapshots)
              .values({
                id: randomUUID(),
                socialAccountId: account.id,
                followers,
                capturedDate: today,
              })
              .onConflictDoNothing();
            followersTracked++;
          }
        } catch (err) {
          logger.warn("collect-insights: snapshot de seguidores falhou", {
            socialAccountId: account.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      logger.error("collect-insights: varredura de seguidores falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const result = {
      collected,
      failed,
      // M-110 #threads-metrics — visibilidade da nova frente no log/retorno.
      threadsCollected,
      threadsFailed,
      threadsScopeDenied,
      followersTracked,
      // M-139 — verificação de bloqueio pós-publicação no YouTube.
      youtubeChecked,
      youtubeBlocked,
    };
    logger.info("collect-insights: concluído", result);
    return result;
  },
});
