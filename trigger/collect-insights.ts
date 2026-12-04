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
  publicationMetricSnapshots,
} from "../src/db/schema.js";
import { fetchYouTubeComplianceStatuses } from "../src/publish/youtube-client.js";
// M-209 — alerta gravado em system_alerts antes da entrega por e-mail.
import { registraAlerta } from "../src/notifications/alert-log.js";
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
import { selectInsightsBatchPerAccount } from "../src/intelligence/insights-selection.js";
import { envFlag } from "../src/config/env.js";
// Fase 15 (M-271) — retratos fixos de 24 h e 7 d.
import {
  buildSnapshotRows,
  isInSnapshotWindow,
  type SnapshotCheckpoint,
  type SnapshotMetrics,
  type SnapshotPlatform,
} from "../src/intelligence/metric-snapshots.js";
// Fase 15 (M-273) — leitura de volta do rótulo de IA.
import {
  fetchMetaAiLabel,
  youtubeAiLabelCheck,
  type AiLabelCheck,
} from "../src/publish/ai-label.js";

const BATCH_LIMIT = 40;
/**
 * M-229 — cota POR CONTA do lote de métricas (IG por conta social; Threads
 * por dono). Posts das últimas 72h entram sempre, além da cota.
 */
const PER_ACCOUNT_LIMIT = 20;
const RECENT_HOURS = 72;
/** Janela de coleta: posts publicados nos últimos N dias (engajamento ainda cresce). */
const COLLECT_WINDOW_DAYS = 30;

/**
 * Fase 15 (M-271) — marcos já gravados por (post, rede). Lê só os posts que
 * estão numa janela de marco. Falha (ex.: migração 0026 ainda não aplicada)
 * → mapa vazio + aviso; a gravação em seguida também falha em silêncio, e a
 * coleta normal segue igual.
 */
async function loadTakenSnapshots(
  publicationIds: string[]
): Promise<Map<string, SnapshotCheckpoint[]>> {
  const taken = new Map<string, SnapshotCheckpoint[]>();
  if (publicationIds.length === 0) return taken;
  try {
    const rows = await db
      .select({
        publicationId: publicationMetricSnapshots.publicationId,
        platform: publicationMetricSnapshots.platform,
        checkpoint: publicationMetricSnapshots.checkpoint,
      })
      .from(publicationMetricSnapshots)
      .where(inArray(publicationMetricSnapshots.publicationId, publicationIds));
    for (const r of rows) {
      const key = `${r.publicationId}:${r.platform}`;
      const list = taken.get(key) ?? [];
      list.push(r.checkpoint as SnapshotCheckpoint);
      taken.set(key, list);
    }
  } catch (err) {
    logger.warn("collect-insights: M-271 — retratos não lidos (migração 0026?)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return taken;
}

/**
 * Fase 15 (M-271) — grava os retratos que vencem agora para um post numa
 * rede. Nunca lança (a coleta não pode cair por causa do retrato). Devolve
 * quantos marcos foram gravados.
 */
async function recordSnapshots(input: {
  publicationId: string;
  platform: SnapshotPlatform;
  publishedAt: Date | null;
  metrics: SnapshotMetrics;
  taken: Map<string, SnapshotCheckpoint[]>;
}): Promise<number> {
  const rows = buildSnapshotRows({
    publicationId: input.publicationId,
    platform: input.platform,
    publishedAt: input.publishedAt,
    now: new Date(),
    metrics: input.metrics,
    taken: input.taken.get(`${input.publicationId}:${input.platform}`) ?? [],
    newId: () => randomUUID(),
  });
  if (rows.length === 0) return 0;
  try {
    await db.insert(publicationMetricSnapshots).values(rows).onConflictDoNothing();
    logger.info("collect-insights: M-271 — retrato gravado", {
      publicationId: input.publicationId,
      platform: input.platform,
      checkpoints: rows.map((r) => r.checkpoint),
      hoursAfterPublish: rows[0].hoursAfterPublish,
    });
    return rows.length;
  } catch (err) {
    logger.warn("collect-insights: M-271 — retrato não gravado", {
      publicationId: input.publicationId,
      platform: input.platform,
      error: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}

/**
 * collect-insights — Fase 3: coleta métricas de performance das publicações.
 *
 * Agendada (a cada 6h). Também disparável manualmente.
 *
 * INSTAGRAM: publicações status='published' COM platformMediaId, publicadas nos
 * últimos 30 dias → atualiza reach/likes/comments/saves/shares + engagementRate
 * + permalink (M-110). M-229: lote POR CONTA (72h sempre + rodízio pela coleta
 * mais antiga), contas carregadas uma vez, e em reel views + tempo médio
 * assistido (flag INSIGHTS_REEL_METRICS, default ON; requer a migração 0022).
 * THREADS (M-110): alvos 'threads' publicados com media id em publication_targets
 * → mapeia views/likes/replies/reposts+quotes para publication_targets (M-229,
 * por rede, inclusive multi-rede) e, em post Threads-ONLY, também para
 * publications + permalink. Mesma janela/seleção por conta do IG.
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

    // M-229 — flag das métricas de reel (views + tempo médio assistido).
    // Default ON; só tem efeito com a migration 0022 aplicada (colunas
    // publications.views / avg_watch_ms).
    const reelMetricsOn = envFlag("INSIGHTS_REEL_METRICS", true);

    // M-229 — candidatos da janela INTEIRA (só colunas leves) e seleção POR
    // CONTA em memória: antes eram os 40 posts globais mais recentes, e a
    // conta que mais publicava monopolizava o lote.
    const candidates = await db
      .select({
        id: publications.id,
        socialAccountId: publications.socialAccountId,
        platformMediaId: publications.platformMediaId,
        format: publications.format,
        permalink: publications.permalink,
        views: publications.views,
        avgWatchMs: publications.avgWatchMs,
        publishedAt: publications.publishedAt,
        metricsCollectedAt: publications.metricsCollectedAt,
      })
      .from(publications)
      .where(
        and(
          eq(publications.status, "published"),
          isNotNull(publications.platformMediaId),
          gte(publications.publishedAt, cutoff)
        )
      )
      .orderBy(desc(publications.publishedAt));

    // Fase 15 (M-271) — post com marco de 24 h/7 d vencendo entra SEMPRE.
    const snapshotNow = new Date();
    const inSnapshotWindow = (c: { publishedAt: Date | null }) =>
      isInSnapshotWindow(c.publishedAt, snapshotNow);
    const rows = selectInsightsBatchPerAccount(
      candidates.map((c) => ({ ...c, groupKey: c.socialAccountId })),
      {
        now: new Date(),
        recentHours: RECENT_HOURS,
        perAccountLimit: PER_ACCOUNT_LIMIT,
        alwaysInclude: inSnapshotWindow,
      }
    );
    const igTaken = await loadTakenSnapshots(
      rows.filter(inSnapshotWindow).map((r) => r.id)
    );
    let snapshotsRecorded = 0;

    logger.info("collect-insights: lote selecionado", {
      count: rows.length,
      candidates: candidates.length,
    });

    // M-229 — contas carregadas UMA vez (antes: 1 SELECT por post, N+1).
    const accountIds = [...new Set(rows.map((r) => r.socialAccountId))];
    const accountById = new Map(
      (accountIds.length > 0
        ? await db
            .select()
            .from(socialAccounts)
            .where(inArray(socialAccounts.id, accountIds))
        : []
      ).map((a) => [a.id, a])
    );
    // Token decifrado uma vez por conta.
    const tokenByAccount = new Map<string, string>();

    let collected = 0;
    let failed = 0;

    for (const pub of rows) {
      try {
        const account = accountById.get(pub.socialAccountId);

        if (!account) {
          throw new Error(`conta social ${pub.socialAccountId} não encontrada`);
        }
        // M-117 — conta desconectada (soft): sem credenciais, não há o que
        // coletar; pula em silêncio (o post e o histórico continuam guardados).
        if (!account.isActive || !account.accessToken) {
          continue;
        }

        let token = tokenByAccount.get(account.id);
        if (token === undefined) {
          token = decryptToken(account.accessToken);
          tokenByAccount.set(account.id, token);
        }
        const isReel = pub.format === "reel";
        const metrics = await fetchMediaInsights(pub.platformMediaId!, token, {
          reelMetrics: reelMetricsOn && isReel,
        });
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
            // M-229 — métricas de reel: só com a flag ON e se é reel; a 3ª
            // chamada falhando (null) mantém o valor anterior.
            ...(reelMetricsOn && isReel
              ? {
                  views: metrics.views ?? pub.views,
                  avgWatchMs: metrics.avgWatchMs ?? pub.avgWatchMs,
                }
              : {}),
            metricsCollectedAt: new Date(),
          })
          .where(eq(publications.id, pub.id));

        snapshotsRecorded += await recordSnapshots({
          publicationId: pub.id,
          platform: "instagram",
          publishedAt: pub.publishedAt,
          metrics: {
            views: isReel ? metrics.views ?? null : null,
            reach: metrics.reach,
            likes: metrics.likes,
            comments: metrics.comments,
            saves: metrics.saves,
            shares: metrics.shares,
            avgWatchMs: isReel ? metrics.avgWatchMs ?? null : null,
          },
          taken: igTaken,
        });

        collected++;
        logger.info("collect-insights: métricas coletadas", {
          publicationId: pub.id,
          reach: metrics.reach,
          views: metrics.views ?? null,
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
      const threadsCandidates = await db
        .select({
          targetId: publicationTargets.id,
          publicationId: publicationTargets.publicationId,
          threadsMediaId: publicationTargets.platformMediaId,
          userId: publications.userId,
          permalink: publications.permalink,
          // M-229 — com âncora do IG = post multi-rede: as colunas de
          // publications ficam com o IG; o Threads grava só no próprio alvo.
          igMediaId: publications.platformMediaId,
          publishedAt: publications.publishedAt,
          metricsCollectedAt: publications.metricsCollectedAt,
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
            // M-110 (fix de review) → M-229: antes só posts Threads-ONLY entravam
            // (num multi-rede as colunas de publications são do IG e o Threads
            // escreveria por cima), e as métricas do Threads de post multi-rede
            // eram perdidas. Agora TODOS entram: as métricas do Threads vão para
            // publication_targets (colunas por rede, migração 0022) e só o
            // Threads-ONLY também escreve em publications. SEM filtro de "já
            // coletado": re-coleta na janela de 30d (rodízio por dono abaixo).
            gte(publications.publishedAt, cutoff)
          )
        )
        .orderBy(desc(publications.publishedAt));

      // M-229 — mesma seleção por conta do IG, agrupada pelo DONO (o token do
      // Threads é por usuário). Em multi-rede o metricsCollectedAt do post é o
      // carimbo do IG — proxy aceitável de "coletado há quanto tempo".
      const threadsRows = selectInsightsBatchPerAccount(
        threadsCandidates.map((c) => ({ ...c, groupKey: c.userId })),
        {
          now: new Date(),
          recentHours: RECENT_HOURS,
          perAccountLimit: PER_ACCOUNT_LIMIT,
          alwaysInclude: inSnapshotWindow,
        }
      );
      const threadsTaken = await loadTakenSnapshots(
        threadsRows.filter(inSnapshotWindow).map((r) => r.publicationId)
      );

      logger.info("collect-insights: lote Threads selecionado", {
        count: threadsRows.length,
        candidates: threadsCandidates.length,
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

          // M-229 — métricas POR REDE no alvo do Threads (sempre, inclusive
          // em post multi-rede, onde antes eram descartadas).
          await db
            .update(publicationTargets)
            .set({
              reach: metrics.reach,
              likes: metrics.likes,
              comments: metrics.comments,
              shares: metrics.shares,
            })
            .where(eq(publicationTargets.id, t.targetId));

          // Threads-ONLY: o post-pai também recebe (colunas de publications).
          // Multi-rede: publications fica com o IG (não sobrescreve).
          if (t.igMediaId === null) {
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
          }

          // Fase 15 (M-271) — no Threads o número do loop é views (a coleta
          // grava views em `reach`; aqui vai na coluna certa do retrato).
          snapshotsRecorded += await recordSnapshots({
            publicationId: t.publicationId,
            platform: "threads",
            publishedAt: t.publishedAt,
            metrics: {
              views: metrics.reach,
              likes: metrics.likes,
              comments: metrics.comments,
              shares: metrics.shares,
            },
            taken: threadsTaken,
          });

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
          // Fase 15 — idade do Short (retrato) e rótulo de IA a conferir.
          publishedAt: publicationTargets.publishedAt,
          aiLabelSent: publicationTargets.aiLabelSent,
          aiLabelCheck: publicationTargets.aiLabelCheck,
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

          // Fase 15 (M-271/M-261) — views, curtidas e comentários do Short
          // (mesma chamada do videos.list) nas colunas por rede e no retrato;
          // e (M-273) a leitura de volta do rótulo de IA.
          const ytTaken = await loadTakenSnapshots(
            targets.filter(inSnapshotWindow).map((t) => t.publicationId)
          );
          for (const s of statuses) {
            if (s.blocked) continue;
            const target = targets.find((t) => t.videoId === s.videoId);
            if (!target) continue;
            try {
              const labelCheck: AiLabelCheck | null =
                target.aiLabelSent === true && target.aiLabelCheck === null
                  ? youtubeAiLabelCheck(s.containsSyntheticMedia)
                  : null;
              if (s.stats || labelCheck) {
                await db
                  .update(publicationTargets)
                  .set({
                    ...(s.stats
                      ? {
                          reach: s.stats.views,
                          likes: s.stats.likes,
                          comments: s.stats.comments,
                        }
                      : {}),
                    ...(labelCheck
                      ? { aiLabelCheck: labelCheck, aiLabelCheckedAt: new Date() }
                      : {}),
                  })
                  .where(eq(publicationTargets.id, target.targetId));
              }
              if (s.stats) {
                snapshotsRecorded += await recordSnapshots({
                  publicationId: target.publicationId,
                  platform: "youtube",
                  publishedAt: target.publishedAt,
                  metrics: {
                    views: s.stats.views,
                    likes: s.stats.likes,
                    comments: s.stats.comments,
                  },
                  taken: ytTaken,
                });
              }
            } catch (err) {
              logger.warn("collect-insights: Fase 15 — números do Short não gravados (segue)", {
                publicationId: target.publicationId,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }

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

          // Alerta o dono (M-209: gravado no painel; e-mail best-effort).
          if (blockedNow.length > 0) {
            const [owner] = await db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, userId))
              .limit(1);
            await registraAlerta({
              source: "collect-insights",
              severity: "warn",
              userId,
              to: owner?.email ?? null,
              subject: `⚠️ Postador: ${blockedNow.length} Short(s) bloqueado(s) pelo YouTube`,
              html:
                `<div style="font-family:sans-serif;font-size:14px;color:#111">` +
                `<p>O YouTube bloqueou Short(s) publicados (Content ID — em geral, música reivindicada):</p>` +
                `<ul>${blockedNow.map((b) => `<li>${b}</li>`).join("")}</ul>` +
                `<p>O status no painel foi atualizado para "falhou" nessas redes. ` +
                `Você pode contestar a claim no YouTube Studio com o certificado da licença da faixa.</p></div>`,
            });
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

    // ── Fase 15 (M-273; RB57): LEITURA DE VOLTA DO RÓTULO DE IA (Meta) ──
    // Alvos do Instagram (feed e Story) e do Threads em que o rótulo foi
    // ENVIADO e ainda não conferido. Uma leitura por alvo; `falso` num post
    // com avatar → alerta ao dono. `nao_verificavel` (a API não devolve o
    // campo) não é falha. O YouTube é conferido no bloco do M-139 acima.
    let aiLabelChecked = 0;
    let aiLabelFalse = 0;
    try {
      const labelTargets = await db
        .select({
          targetId: publicationTargets.id,
          publicationId: publicationTargets.publicationId,
          platform: publicationTargets.platform,
          mediaId: publicationTargets.platformMediaId,
          userId: publications.userId,
          socialAccountId: publications.socialAccountId,
        })
        .from(publicationTargets)
        .innerJoin(
          publications,
          eq(publicationTargets.publicationId, publications.id)
        )
        .where(
          and(
            inArray(publicationTargets.platform, [
              "instagram",
              "instagram_story",
              "threads",
            ]),
            eq(publicationTargets.status, "published"),
            eq(publicationTargets.aiLabelSent, true),
            isNull(publicationTargets.aiLabelCheck),
            isNotNull(publicationTargets.platformMediaId),
            gte(publicationTargets.publishedAt, cutoff)
          )
        )
        .limit(BATCH_LIMIT);

      const tokenCache = new Map<string, string | null>();
      const tokenFor = async (
        kind: "meta" | "threads",
        id: string
      ): Promise<string | null> => {
        const key = `${kind}:${id}`;
        if (tokenCache.has(key)) return tokenCache.get(key) ?? null;
        const [acc] =
          kind === "meta"
            ? await db
                .select({ accessToken: socialAccounts.accessToken, isActive: socialAccounts.isActive })
                .from(socialAccounts)
                .where(eq(socialAccounts.id, id))
                .limit(1)
            : await db
                .select({ accessToken: socialAccounts.accessToken, isActive: socialAccounts.isActive })
                .from(socialAccounts)
                .where(
                  and(
                    eq(socialAccounts.userId, id),
                    eq(socialAccounts.platform, "threads"),
                    eq(socialAccounts.isActive, true)
                  )
                )
                .limit(1);
        const token =
          acc && acc.isActive && acc.accessToken ? decryptToken(acc.accessToken) : null;
        tokenCache.set(key, token);
        return token;
      };

      for (const t of labelTargets) {
        try {
          const platform = t.platform as "instagram" | "instagram_story" | "threads";
          const token =
            platform === "threads"
              ? await tokenFor("threads", t.userId)
              : await tokenFor("meta", t.socialAccountId);
          if (!token) continue;
          const check = await fetchMetaAiLabel(platform, t.mediaId!, token);
          await db
            .update(publicationTargets)
            .set({ aiLabelCheck: check, aiLabelCheckedAt: new Date() })
            .where(eq(publicationTargets.id, t.targetId));
          aiLabelChecked++;
          if (check === "falso") {
            aiLabelFalse++;
            const [owner] = await db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, t.userId))
              .limit(1);
            await registraAlerta({
              source: "collect-insights",
              severity: "warn",
              userId: t.userId,
              to: owner?.email ?? null,
              subject: `⚠️ Postador: post com avatar sem o rótulo de IA no ${platform}`,
              html:
                `<div style="font-family:sans-serif;font-size:14px;color:#111">` +
                `<p>O robô pediu o rótulo de IA ao publicar, mas a rede <b>${platform}</b> devolveu o post SEM o rótulo.</p>` +
                `<p>Marque o rótulo à mão no app da rede e confira os próximos posts com avatar. Se repetir, desligue o envio com <code>AI_LABEL_API=off</code> até a causa ser vista.</p></div>`,
            });
          }
        } catch (err) {
          logger.warn("collect-insights: M-273 — leitura do rótulo falhou (segue)", {
            publicationId: t.publicationId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      // Antes da migração 0026 as colunas não existem: a leitura só não roda.
      logger.warn("collect-insights: M-273 — leitura dos rótulos de IA pulada", {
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
      // Fase 15 — retratos de 24 h/7 d gravados e rótulos de IA conferidos.
      snapshotsRecorded,
      aiLabelChecked,
      aiLabelFalse,
    };
    logger.info("collect-insights: concluído", result);
    return result;
  },
});
