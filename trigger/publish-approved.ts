// trigger/publish-approved.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, or, isNull, lte, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client.js";
import {
  publications,
  socialAccounts,
  publicationTargets,
  subscriptions,
  users,
} from "../src/db/schema.js";
import { hasActiveAccess } from "../src/billing/access.js";
import {
  getMetaErrorCode,
  isRateLimitMetaError,
  isDailyLimitMetaError,
} from "../src/publish/error-classifier.js";
import {
  parseTargetPlatforms,
  platformSupportsFormat,
} from "../src/publish/platforms.js";
import {
  publishToPlatform,
  PlatformUnavailableError,
} from "../src/publish/multi-publisher.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { sendEmail, EMAIL_FROM } from "../src/notifications/resend.js";
import { buildAlreadyPublishedMap } from "../src/orchestration/publish-idempotency.js";
import { detectCtaViolationsInText } from "../src/generation/quality-gate.js";

const BATCH_LIMIT = 20;

/** Junta os textos dos slides (JSON) p/ a checagem anti-slop de publicação. */
function joinSlidesText(raw: string | null): string {
  if (!raw) return "";
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter((s) => typeof s === "string").join("\n")
      : "";
  } catch {
    return raw;
  }
}

// Defer em rate-limit: curto para throttle (passa em minutos),
// longo para limite DIÁRIO de publicações (reseta no dia seguinte).
const RATE_LIMIT_DEFER_MS = 15 * 60 * 1000; // 15 min
const DAILY_LIMIT_DEFER_MS = 6 * 60 * 60 * 1000; // 6 h

/**
 * publish-approved — Fluxo SaaS: publica itens aprovados no Instagram.
 *
 * Agendada (a cada 10 min). Também pode ser disparada manualmente
 * (publishApprovedTask.trigger()).
 *
 * CONCORRÊNCIA (anti-duplicação): o lote é RESERVADO atomicamente —
 * UPDATE status 'approved'→'publishing' num único statement (o recheck de
 * row-lock do Postgres garante que dois runs sobrepostos nunca reservam a
 * mesma linha). Como maxDuration (300s) < intervalo do cron (10 min), uma
 * linha ainda em 'publishing' no início de um run É de um run morto:
 * recuperamos para 'failed' com motivo explícito (falha BARULHENTA — o cron
 * de notificações envia e-mail) em vez de re-publicar às cegas (que poderia
 * duplicar um post que JÁ chegou ao Instagram antes do crash).
 *
 * TRATAMENTO POR TIPO DE ERRO:
 *   - rate-limit (4/17/32/613/429) → volta para 'approved' com
 *     scheduledFor=+15min e interrompe o lote (não martelar a API)
 *   - limite diário (9/2207042)    → volta para 'approved' com scheduledFor=+6h
 *   - token morto (190)            → 'failed' + DESATIVA a conta social
 *     (isActive=false): para de gerar conteúdo para uma conta que não pode
 *     publicar, e o e-mail de falha avisa o dono que precisa reconectar
 *   - demais erros                 → 'failed' + failureReason (e-mail via cron)
 *
 * O accessToken NUNCA é logado.
 *
 * Returns: { published, failed, deferred, recovered }
 */
export const publishApprovedTask = schedules.task({
  id: "publish-approved",
  cron: "*/10 * * * *",
  // M-68 #4 — sobe o teto de 300s (global) para 480s: um reel lento (poll do
  // container na Meta pode levar ~270s) não estoura mais o run e vira "failed"
  // falso. 480 < 600s (intervalo do cron */10), preservando a invariante do
  // Passo 0 (linha 'publishing' no início de um run = run MORTO, não concorrente).
  maxDuration: 480,
  run: async () => {
    const now = new Date();

    // ── Passo 0: recuperar claims órfãos de runs mortos ──
    // (ver bloco de CONCORRÊNCIA acima: 'publishing' aqui = run que crashou)
    const stale = await db
      .update(publications)
      .set({
        status: "failed",
        failureReason:
          "Publicação interrompida no meio do processo (falha de infraestrutura). " +
          "ATENÇÃO: verifique no Instagram se o post saiu antes de reaprovar.",
      })
      .where(eq(publications.status, "publishing"))
      .returning({ id: publications.id });

    if (stale.length > 0) {
      logger.error("publish-approved: claims órfãos recuperados como 'failed'", {
        count: stale.length,
        ids: stale.map((s) => s.id),
      });
    }

    // ── Passo 1: RESERVA atômica do lote ('approved' → 'publishing') ──
    const claimed = await db
      .update(publications)
      .set({ status: "publishing" })
      .where(
        and(
          // Recheck no UPDATE: sob corrida, o row-lock + reavaliação do WHERE
          // impede que dois runs reservem a mesma linha.
          eq(publications.status, "approved"),
          inArray(
            publications.id,
            db
              .select({ id: publications.id })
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
              .limit(BATCH_LIMIT)
          )
        )
      )
      .returning();

    logger.info("publish-approved: lote reservado", { count: claimed.length });

    // ── PAYWALL (W-26): "pausar e preservar". Publicações de usuários sem
    // plano ativo voltam para 'approved' (NÃO publicam) e retomam quando o
    // dono assinar. Evita que um item aprovado durante o trial vaze depois
    // do vencimento.
    let pausedNoPlan = 0;
    const ownerIds = [...new Set(claimed.map((p) => p.userId))];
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
    const toPublish: typeof claimed = [];
    for (const pub of claimed) {
      if (entitled.has(pub.userId)) {
        toPublish.push(pub);
      } else {
        await db
          .update(publications)
          .set({ status: "approved" })
          .where(eq(publications.id, pub.id));
        pausedNoPlan++;
      }
    }
    if (pausedNoPlan > 0) {
      logger.info("publish-approved: pausado por falta de plano ativo", {
        pausedNoPlan,
      });
    }

    let published = 0;
    let failed = 0;
    let deferred = 0;

    for (const pub of toPublish) {
      try {
        // ── M-73 — REDE ANTI-SLOP NO MOMENTO DE PUBLICAR (backstop final) ──
        // A trava de GERAÇÃO (M-70) pode não pegar uma frase nova de "isca", e
        // posts já na fila (gerados antes de um fix) escapam dela. Aqui, ANTES de
        // QUALQUER rede ver o post, re-checamos legenda+slides por CTA desonesta
        // (link na bio / entrega por DM / oferta inexistente — guia/material que
        // não existe). Se violar, NÃO publica em rede nenhuma: marca 'failed' com
        // motivo claro. Garante que isso NUNCA chega na audiência, custe o que custar.
        const ctaText = (pub.caption ?? "") + "\n" + joinSlidesText(pub.slides);
        const ctaViolations = detectCtaViolationsInText(ctaText);
        if (ctaViolations.length > 0) {
          await db
            .update(publications)
            .set({
              status: "failed",
              failureReason: `Bloqueado na publicação por CTA desonesta (${ctaViolations.join(
                ", "
              )}). A conta não entrega material/guia e não controla a bio. Regenere ou edite a legenda (CTA só de engajamento) e reaprove.`,
            })
            .where(eq(publications.id, pub.id));
          failed++;
          logger.error(
            "publish-approved: BLOQUEADO por CTA desonesta ANTES de publicar (backstop M-73)",
            { publicationId: pub.id, violations: ctaViolations }
          );
          continue;
        }

        // ── v4.2 MULTIPLATAFORMA: fan-out pelos alvos escolhidos na
        // aprovação. Instagram mantém a semântica original (rate-limit
        // defere a publicação inteira; 190 desativa a conta); redes
        // secundárias falham ISOLADAMENTE no seu publication_target sem
        // derrubar as demais.
        const targets = parseTargetPlatforms(pub.targetPlatforms);

        // Garante 1 linha de alvo por plataforma (idempotente).
        for (const platform of targets) {
          await db
            .insert(publicationTargets)
            .values({
              id: randomUUID(),
              publicationId: pub.id,
              platform,
              status: "pending",
            })
            .onConflictDoNothing();
        }

        // ── M-65: idempotência por alvo. Carrega o estado atual dos targets
        // para NÃO republicar um alvo que JÁ saiu num run anterior (retry após
        // defer de rate-limit, ou re-aprovação de um claim órfão que já tinha
        // publicado numa rede secundária) — senão sai um post DUPLICADO público.
        const alreadyPublished = buildAlreadyPublishedMap(
          await db
            .select({
              platform: publicationTargets.platform,
              status: publicationTargets.status,
              platformMediaId: publicationTargets.platformMediaId,
            })
            .from(publicationTargets)
            .where(eq(publicationTargets.publicationId, pub.id))
        );

        let igMediaId: string | null = null;
        let anyPublished = false;
        let igError: unknown = null;

        for (const platform of targets) {
          // M-65: alvo já publicado num run anterior → não republica (idempotência).
          if (alreadyPublished.has(platform)) {
            anyPublished = true;
            if (platform === "instagram") {
              igMediaId = alreadyPublished.get(platform) ?? igMediaId;
            }
            logger.info(
              "publish-approved: alvo já publicado, pulando (idempotência)",
              { publicationId: pub.id, platform }
            );
            continue;
          }
          // Formato não suportado pela rede → skipped (não é falha).
          if (!platformSupportsFormat(platform, pub.format)) {
            await db
              .update(publicationTargets)
              .set({
                status: "skipped",
                failureReason: `formato '${pub.format}' não suportado no ${platform}`,
              })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );
            continue;
          }

          // Resolver a conta conectada da rede.
          const [account] =
            platform === "instagram"
              ? await db
                  .select()
                  .from(socialAccounts)
                  .where(eq(socialAccounts.id, pub.socialAccountId))
                  .limit(1)
              : await db
                  .select()
                  .from(socialAccounts)
                  .where(
                    and(
                      eq(socialAccounts.userId, pub.userId),
                      eq(socialAccounts.platform, platform),
                      eq(socialAccounts.isActive, true)
                    )
                  )
                  .limit(1);

          if (!account) {
            await db
              .update(publicationTargets)
              .set({
                status: "failed",
                failureReason: `conta do ${platform} não conectada`,
              })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );
            if (platform === "instagram") {
              igError = new Error(
                `conta social ${pub.socialAccountId} não encontrada`
              );
            }
            continue;
          }

          try {
            // Token cifrado em repouso — decifra na hora; NÃO logar.
            const mediaId = await publishToPlatform(platform, pub, {
              platformAccountId: account.platformAccountId,
              accessToken: decryptToken(account.accessToken),
              refreshToken: account.refreshToken
                ? decryptToken(account.refreshToken)
                : null,
            });

            await db
              .update(publicationTargets)
              .set({
                status: "published",
                platformMediaId: mediaId,
                failureReason: null,
                publishedAt: new Date(),
              })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );

            anyPublished = true;
            if (platform === "instagram") igMediaId = mediaId;
            logger.info("publish-approved: publicado no alvo", {
              publicationId: pub.id,
              platform,
              format: pub.format,
            });
          } catch (targetErr) {
            const reason =
              targetErr instanceof Error
                ? targetErr.message
                : String(targetErr);
            await db
              .update(publicationTargets)
              .set({ status: "failed", failureReason: reason })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );

            if (platform === "instagram") {
              // Instagram dita a semântica da publicação (defer/190/etc).
              igError = targetErr;
            } else {
              logger.error("publish-approved: falha em rede secundária", {
                publicationId: pub.id,
                platform,
                unavailable: targetErr instanceof PlatformUnavailableError,
                error: reason,
              });
            }
          }
        }

        // ── Status final da PUBLICAÇÃO ──
        const igInTargets = targets.includes("instagram");
        if (igInTargets && igError) {
          throw igError; // tratado pelo catch abaixo (defer/190/failed)
        }
        if (!anyPublished) {
          throw new Error(
            "nenhuma plataforma-alvo publicou (ver publication_targets)"
          );
        }

        await db
          .update(publications)
          .set({
            status: "published",
            platformMediaId: igMediaId, // insights seguem ancorados no IG
            publishedAt: new Date(),
            failureReason: null,
          })
          .where(eq(publications.id, pub.id));

        published++;
        logger.info("publish-approved: publicado", {
          publicationId: pub.id,
          format: pub.format,
          targets,
          platformMediaId: igMediaId,
        });

        // ── Notificação de sucesso ao dono ──
        // Degradação graciosa: falha de e-mail NÃO derruba a publicação.
        // Fast-follow: adicionar toggle por usuário (ver docs/MELHORIAS.md).
        try {
          const resendKey = process.env.RESEND_API_KEY;
          if (resendKey) {
            const [owner] = await db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, pub.userId))
              .limit(1);

            if (owner?.email) {
              const platformLabels: Record<string, string> = {
                instagram: "Instagram",
                facebook: "Facebook",
                tiktok: "TikTok",
                youtube: "YouTube",
                twitter: "X (Twitter)",
                linkedin: "LinkedIn",
                threads: "Threads",
              };
              const publishedPlatforms = targets
                .map((p) => platformLabels[p] ?? p)
                .join(", ");

              const caption = pub.caption ?? "";
              const preview =
                caption.length > 80
                  ? caption.slice(0, 80).trimEnd() + "…"
                  : caption || "(sem legenda)";

              const horasBrt = new Date(Date.now() - 3 * 60 * 60 * 1000);
              const hh = String(horasBrt.getUTCHours()).padStart(2, "0");
              const mm = String(horasBrt.getUTCMinutes()).padStart(2, "0");
              const timeBrt = `${hh}:${mm} BRT`;

              const firstPlatform =
                platformLabels[targets[0] ?? "instagram"] ?? targets[0] ?? "Instagram";

              await sendEmail(resendKey, {
                from: EMAIL_FROM,
                to: owner.email,
                subject: `✅ Publiquei no ${firstPlatform} 🎉`,
                html: [
                  `<div style="font-family:sans-serif;font-size:14px;color:#111">`,
                  `<p>O Postador acabou de publicar no <strong>${publishedPlatforms}</strong> às <strong>${timeBrt}</strong>:</p>`,
                  `<blockquote style="border-left:3px solid #e2e8f0;margin:8px 0;padding:4px 12px;color:#555">"${preview}"</blockquote>`,
                  `<p>Veja no seu perfil. 🚀</p>`,
                  `</div>`,
                ].join(""),
              });

              logger.info("publish-approved: e-mail de sucesso enviado", {
                publicationId: pub.id,
              });
            }
          } else {
            // Chave ausente: aviso silencioso, não bloqueia publicação.
            console.warn(
              "publish-approved: RESEND_API_KEY não configurada — e-mail de sucesso não enviado (publication",
              pub.id + ")"
            );
          }
        } catch (emailErr) {
          // Falha de e-mail nunca afeta o status da publicação.
          console.warn(
            "publish-approved: falha ao enviar e-mail de sucesso (publication",
            pub.id + "):",
            emailErr instanceof Error ? emailErr.message : String(emailErr)
          );
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        const metaCode = getMetaErrorCode(error);

        // ── Rate-limit / limite diário: NÃO é falha definitiva. Devolve o
        // item à fila com defer e interrompe o lote (a API está saturada —
        // continuar só queimaria quota).
        if (
          metaCode !== undefined &&
          (isRateLimitMetaError(metaCode) || isDailyLimitMetaError(metaCode))
        ) {
          const deferMs = isDailyLimitMetaError(metaCode)
            ? DAILY_LIMIT_DEFER_MS
            : RATE_LIMIT_DEFER_MS;
          const retryAt = new Date(Date.now() + deferMs);

          try {
            // Este item volta com defer; os demais reservados voltam imediatos.
            await db
              .update(publications)
              .set({ status: "approved", scheduledFor: retryAt })
              .where(eq(publications.id, pub.id));
            // Devolve o RESTANTE do lote ainda em 'publishing' (os já
            // processados estão em 'published'/'failed' — o guard de status
            // garante que não são tocados).
            const remaining = claimed
              .filter((p) => p.id !== pub.id)
              .map((p) => p.id);
            if (remaining.length > 0) {
              await db
                .update(publications)
                .set({ status: "approved" })
                .where(
                  and(
                    eq(publications.status, "publishing"),
                    inArray(publications.id, remaining)
                  )
                );
            }
          } catch (revertErr) {
            logger.error("publish-approved: falha ao devolver lote à fila", {
              error:
                revertErr instanceof Error
                  ? revertErr.message
                  : String(revertErr),
            });
          }

          deferred++;
          logger.warn(
            "publish-approved: rate-limit da Meta — lote devolvido à fila",
            { publicationId: pub.id, metaCode, retryAt: retryAt.toISOString() }
          );
          break; // interrompe o lote
        }

        // ── Token morto (190): falha + DESATIVA a conta (exige reconexão).
        if (metaCode === 190) {
          try {
            await db
              .update(socialAccounts)
              .set({ isActive: false })
              .where(eq(socialAccounts.id, pub.socialAccountId));
            logger.error(
              "publish-approved: TOKEN INVÁLIDO — conta social DESATIVADA, requer reconexão no dashboard",
              { socialAccountId: pub.socialAccountId }
            );
          } catch (deactivateErr) {
            logger.error("publish-approved: falha ao desativar conta", {
              socialAccountId: pub.socialAccountId,
              error:
                deactivateErr instanceof Error
                  ? deactivateErr.message
                  : String(deactivateErr),
            });
          }
        }

        failed++;
        logger.error("publish-approved: falha ao publicar", {
          publicationId: pub.id,
          format: pub.format,
          metaCode,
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

    logger.info("publish-approved: concluído", {
      published,
      failed,
      deferred,
      recovered: stale.length,
      pausedNoPlan,
    });
    return {
      published,
      failed,
      deferred,
      recovered: stale.length,
      pausedNoPlan,
    };
  },
});
