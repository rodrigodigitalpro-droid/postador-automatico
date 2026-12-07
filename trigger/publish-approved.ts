// trigger/publish-approved.ts
// M-205 — `task` alem de `schedules`: o ciclo virou task NORMAL (disparavel
// pelo "Publicar agora") e o cron ficou como casca que a invoca.
import { condicaoDoPortao } from "../src/brand/revisao.js";
import { schedules, task, logger } from "@trigger.dev/sdk";
import {
  and,
  eq,
  ne,
  or,
  not,
  isNull,
  lte,
  lt,
  gte,
  inArray,
  notExists,
  sql,
  type SQL,
} from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client.js";
import {
  publications,
  socialAccounts,
  publicationTargets,
  subscriptions,
  users,
  viralCandidates,
} from "../src/db/schema.js";
import {
  xTrendsHoldSince,
  xTrendsSkipLine,
} from "../src/orchestration/x-trends-only.js";
import { hasActiveAccess } from "../src/billing/access.js";
import {
  getMetaErrorCode,
  isRateLimitMetaError,
  isDailyLimitMetaError,
  isMediaNotReadyMetaError,
  // M-176 — defer de transitório em rede secundária exclui os fatais.
  isFatalMetaError,
} from "../src/publish/error-classifier.js";
import {
  parseTargetPlatforms,
  platformSupportsFormat,
} from "../src/publish/platforms.js";
import {
  publishToPlatform,
  PlatformUnavailableError,
  type PublishReport,
} from "../src/publish/multi-publisher.js";
// M-217 — media_publish sem resposta confiável: nunca republica às cegas.
import {
  UncertainPublishError,
  MEDIA_ID_NAO_RECUPERADO,
} from "../src/publish/meta-client.js";
import {
  zernioAccountIdFor,
  ZernioTransientError,
} from "../src/publish/zernio-client.js";
import { decryptToken, encryptToken } from "../src/crypto/token-crypto.js";
import { sendEmail, EMAIL_FROM } from "../src/notifications/resend.js";
// M-209/M-210 — alertas gravados em system_alerts (painel) + e-mail best-effort.
import { registraAlerta } from "../src/notifications/alert-log.js";
import {
  buildAlreadyPublishedMap,
  buildUncertainProcessingSet,
  UNCERTAIN_STATE_REASON,
} from "../src/orchestration/publish-idempotency.js";
import {
  isStaleClaim,
  STALE_CLAIM_MS,
} from "../src/orchestration/publish-approved-core.js";
import {
  refreshLongLivedToken,
  decideOn190,
  deveDesativarContaSecundaria,
} from "../src/orchestration/refresh-token-core.js";
import { detectCtaViolationsInText } from "../src/generation/quality-gate.js";
import { stripSystemAppends } from "../src/publish/strip-system-appends.js";
// P-0009/T-02 — a ponte dos tweet-reels (OR4) e a resposta própria do produtor (RB45).
import { playbookRegimeFor } from "../src/orchestration/owner-regime.js";
import { redeDaPonte } from "../src/brand/ponte.js";
import { ThreadsApiClient } from "../src/publish/threads-client.js";
import { envFlag as envFlagProdutor } from "../src/config/env.js";
// M-227 — primeiro comentário pós-publicação (flag FIRST_COMMENT, best-effort).
import {
  maybePostFirstComment,
  firstCommentEnabled,
} from "../src/publish/first-comment.js";
import {
  evaluateDuplicateBlock,
  DUPLICATE_WINDOW_DAYS,
} from "../src/publish/duplicate-guard.js";

const BATCH_LIMIT = 20;

/**
 * M-239 — X_TRENDS_ONLY: SEGURA (não publica, não apaga) o que já estava
 * aprovado na fila do dono ANTES da virada e não é tweet-reel do X.
 *
 * Linha segurada = dono (VIRAL_RADAR_USER_ID) E criada antes de
 * X_TRENDS_ONLY_SINCE E sem candidato 'x' ligado (viral_candidates.
 * used_publication_id). Ela continua 'approved' e simplesmente não entra na
 * seleção — volta a sair sozinha se a flag for desligada ou o SINCE removido.
 * O que é criado DEPOIS do SINCE e não é X só pode ser manual (as lanes
 * automáticas não-X do dono foram cortadas a montante), então publica normal.
 * Sem SINCE definido → undefined (nada segurado; and() ignora undefined).
 * Espelho puro e testado: shouldHoldForXTrendsOnly (x-trends-only.ts).
 */
function xTrendsHoldExclusion(): SQL | undefined {
  const hold = xTrendsHoldSince();
  if (!hold) return undefined;
  logger.info(
    xTrendsSkipLine(
      `fila aprovada não-X do dono criada antes de ${hold.since.toISOString()} (segurada, não apagada)`
    )
  );
  return not(
    and(
      eq(publications.userId, hold.ownerId),
      lt(publications.createdAt, hold.since),
      notExists(
        db
          .select({ one: sql`1` })
          .from(viralCandidates)
          .where(
            and(
              eq(viralCandidates.usedPublicationId, publications.id),
              eq(viralCandidates.sourcePlatform, "x")
            )
          )
      )
    )!
  );
}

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
// M-83 — mídia ainda processando (#601): defer CURTO; o IG costuma indexar em
// poucos minutos. NÃO interrompe o lote (não é saturação de API, é só esta mídia).
const MEDIA_NOT_READY_DEFER_MS = 4 * 60 * 1000; // 4 min
// AUD-F2 — após renovar o token no erro 190, devolvemos a publicação à fila com
// defer curto (2min) para o próximo run publicar já com o token novo em mãos.
const TOKEN_REFRESHED_DEFER_MS = 2 * 60 * 1000; // 2 min
// AUD-F2 (review) — timeout de rede (AbortSignal.timeout dos fetches da Meta):
// transitório, NÃO falha definitiva. Defer curto e segue o lote.
const NETWORK_TIMEOUT_DEFER_MS = 5 * 60 * 1000; // 5 min

/**
 * M-217 — motivo gravado no alvo/publicação quando o media_publish ficou sem
 * resposta confiável e a Meta não confirmou nada: o aviso padrão de estado
 * incerto + o container, para o dono conferir na rede antes de reaprovar.
 */
function uncertainPublishReason(err: UncertainPublishError): string {
  return `${UNCERTAIN_STATE_REASON} (container ${err.containerId})`;
}

/**
 * AUD-F2 (review) — o AbortSignal.timeout lança DOMException name='TimeoutError'
 * (ou 'AbortError' em runtimes antigos), que NÃO carrega metaErrorCode — sem este
 * guard, um timeout transiente da Meta caía no fallthrough genérico e virava
 * 'failed' DEFINITIVO em vez de defer.
 * M-217 — desde o M-217 o timeout do media_publish NÃO chega aqui (vira
 * UncertainPublishError); sobram os de criação/status de container, em que
 * comprovadamente nada foi publicado.
 */
function isNetworkTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

/**
 * AUD-F2 (review) — reverte os targets 'processing' de uma publicação para
 * 'pending'. OBRIGATÓRIO em TODO caminho de DEFER (rate-limit, media-not-ready,
 * timeout de rede, 190-renovado): nesses casos a rede RECUSOU/não completou a
 * operação, então o envio comprovadamente NÃO aconteceu — deixar o target em
 * 'processing' faria o retry tratá-lo como "estado incerto" (anti-duplicata) e
 * falhá-lo, matando um defer legítimo. 'processing' só deve sobreviver quando o
 * RUN MORREU no meio do envio (aí sim o estado é incerto de verdade).
 *
 * M-217 — `igFailureReason`: nos defers do catch da publicação, o alvo do
 * Instagram JÁ foi gravado 'failed' (com a mensagem deste mesmo erro) antes
 * do throw. Ele também volta a 'pending' — senão o retry republicava com o
 * alvo parado em 'failed', e o guard "marca 'processing' só de 'pending'"
 * não armava a proteção de estado incerto se o run morresse no meio.
 * Casa pela mensagem exata para nunca ressuscitar um 'failed' de outro motivo.
 */
async function revertProcessingTargets(
  publicationId: string,
  igFailureReason?: string
): Promise<void> {
  try {
    await db
      .update(publicationTargets)
      .set({ status: "pending" })
      .where(
        and(
          eq(publicationTargets.publicationId, publicationId),
          igFailureReason === undefined
            ? eq(publicationTargets.status, "processing")
            : or(
                eq(publicationTargets.status, "processing"),
                and(
                  eq(publicationTargets.platform, "instagram"),
                  eq(publicationTargets.status, "failed"),
                  eq(publicationTargets.failureReason, igFailureReason)
                )
              )
        )
      );
  } catch (revertErr) {
    logger.error(
      "publish-approved: falha ao reverter target 'processing' no defer",
      {
        publicationId,
        error:
          revertErr instanceof Error ? revertErr.message : String(revertErr),
      }
    );
  }
}

/**
 * publish-approved — Fluxo SaaS: publica itens aprovados no Instagram.
 *
 * Agendada (a cada 10 min). Também pode ser disparada manualmente
 * (publishApprovedTask.trigger()).
 *
 * CONCORRÊNCIA (anti-duplicação): o lote é RESERVADO atomicamente —
 * UPDATE status 'approved'→'publishing' num único statement (o recheck de
 * row-lock do Postgres garante que dois runs sobrepostos nunca reservam a
 * mesma linha). Como maxDuration (480s) < intervalo do cron (10 min), uma
 * linha em 'publishing' VELHA (carimbada há mais que STALE_CLAIM_MS via
 * updatedAt) é de um run morto: recuperamos para 'failed' com motivo explícito
 * (falha BARULHENTA — o cron de notificações envia e-mail) em vez de re-publicar
 * às cegas (que poderia duplicar um post que JÁ chegou ao Instagram antes do
 * crash). Claims RECENTES são deixados quietos (podem estar em voo num run vivo /
 * disparo manual concorrente) — ver isStaleClaim/STALE_CLAIM_MS.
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
// ============================================================
// M-205 — CICLO DE PUBLICAÇÃO COMO TASK NORMAL; O CRON VIRA A CASCA.
//
// Mesma correção do radar, e achada pelo MESMO teste (trigger-alvos-m205):
// o "Publicar agora" (M-157) em web/app/(dashboard)/actions.ts chamava
// triggerTask('publish-approved') — `schedules.task`, que a API aceita, põe
// em QUEUED e deixa expirar. O botão NUNCA adiantou nada: o post só saía
// quando o cron de 10min passava por cima.
//
// Passou despercebido porque o comentário do M-157 já assumia best-effort
// ("se o disparo falhar, o cron pega em ≤10min") — então um disparo inócuo
// parecia o caso raro previsto, e não o que era: 100% das vezes.
//
// Com o trabalho aqui, numa task normal, "Publicar agora" publica agora.
// ============================================================
export const publishApprovedRunTask = task({
  id: "publish-approved-run",
  // M-68 #4 — sobe o teto de 300s (global) para 480s: um reel lento (poll do
  // container na Meta pode levar ~270s) não estoura mais o run e vira "failed"
  // falso. 480 < 600s (intervalo do cron */10), preservando a invariante do
  // Passo 0 (linha 'publishing' no início de um run = run MORTO, não concorrente).
  maxDuration: 480,
  run: async () => {
    const now = new Date();

    // ── Passo 0: recuperar claims ÓRFÃOS de runs mortos ──
    // (ver bloco de CONCORRÊNCIA acima). AUD-F2: NÃO falhamos QUALQUER
    // 'publishing' — só os VELHOS (claim carimbado há mais que STALE_CLAIM_MS
    // via updatedAt). Um 'publishing' recente pode estar EM VOO num run vivo
    // (disparo manual concorrente); falhá-lo perderia um item legítimo e poderia
    // duplicar um post que já saiu. Selecionamos candidatos e decidimos com a
    // função PURA isStaleClaim (testável em isolamento).
    const publishingRows = await db
      .select({ id: publications.id, updatedAt: publications.updatedAt })
      .from(publications)
      .where(eq(publications.status, "publishing"));

    const staleIds = publishingRows
      .filter((r) => isStaleClaim(r.updatedAt, now))
      .map((r) => r.id);

    let stale: { id: string }[] = [];
    if (staleIds.length > 0) {
      stale = await db
        .update(publications)
        .set({
          status: "failed",
          failureReason:
            "Publicação interrompida no meio do processo (falha de infraestrutura). " +
            "ATENÇÃO: verifique no Instagram se o post saiu antes de reaprovar.",
        })
        // Guard de status: só toca linhas AINDA em 'publishing' (evita corrida
        // com um run que finalizou a linha entre o SELECT e este UPDATE).
        .where(
          and(
            eq(publications.status, "publishing"),
            inArray(publications.id, staleIds)
          )
        )
        .returning({ id: publications.id });

      // AUD-F2 — targets ÓRFÃOS: um target 'processing' de um claim órfão teve o
      // envio ARRANCADO mas nunca concluído. Estado INCERTO (o post pode ter saído
      // naquela rede): marca 'failed' com aviso claro em vez de deixar 'processing'
      // pendurado (o que faria o retry pular ou republicar às cegas).
      const recoveredIds = stale.map((s) => s.id);
      if (recoveredIds.length > 0) {
        try {
          await db
            .update(publicationTargets)
            .set({ status: "failed", failureReason: UNCERTAIN_STATE_REASON })
            .where(
              and(
                eq(publicationTargets.status, "processing"),
                inArray(publicationTargets.publicationId, recoveredIds)
              )
            );
        } catch (targetRecoverErr) {
          logger.error(
            "publish-approved: falha ao recuperar targets 'processing' órfãos",
            {
              error:
                targetRecoverErr instanceof Error
                  ? targetRecoverErr.message
                  : String(targetRecoverErr),
            }
          );
        }
      }
    }

    if (stale.length > 0) {
      logger.error("publish-approved: claims órfãos recuperados como 'failed'", {
        count: stale.length,
        ids: stale.map((s) => s.id),
      });
    }

    // ── Passo 1: RESERVA atômica do lote ('approved' → 'publishing') ──
    // M-239 — exclusão da fila não-X do dono sob X_TRENDS_ONLY (ver helper).
    // P-0009 — PORTÃO DO REVISOR, a 2ª trava (no próprio publicador): post do
    // produtor só é reservado com revisao = 'aprovado' (quem e quando no post).
    const xTrendsHold = and(xTrendsHoldExclusion(), condicaoDoPortao());
    const claimed = await db
      .update(publications)
      // AUD-F2 — carimba QUANDO a linha foi reservada. O Passo 0 usa este
      // updatedAt (via isStaleClaim) para distinguir claim de run morto (velho)
      // de claim em voo de um run vivo (recente). Sem o carimbo, um run travado
      // ficaria eternamente "recente" e nunca seria recuperado — por isso o
      // .set() explícito (não confiamos no $onUpdate para o carimbo do claim).
      .set({ status: "publishing", updatedAt: now })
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
                  ),
                  xTrendsHold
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
        // M-160 — os appends do MOTOR (crédito da fonte, linha do funil DM)
        // são honestos por construção e saem ANTES do check: sem isso o link
        // real do crédito casava url-inventada e matava post aprovado NA HORA
        // de publicar (incidente 18/07, post 87f2b6bf).
        const ctaText = stripSystemAppends(
          (pub.caption ?? "") + "\n" + joinSlidesText(pub.slides)
        );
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

        // ── M-197 — TRAVA UNIVERSAL ANTI-DUPLICATA (backstop final) ────────
        // Ordem do fundador (04/08): "impeça publicações duplicadas seja por
        // qualquer motivo que for". As travas do radar (M-185/M-193) agem na
        // ORIGEM e comparam o título da FONTE — cegas quando dois autores
        // comentam a MESMA notícia com textos diferentes (caso Qwen 3.8-Max,
        // publicado 2x em 04/08). Aqui a comparação é da LEGENDA FINAL, o
        // único artefato que existe em TODOS os caminhos: radar, geração
        // normal, post manual do painel e qualquer rota futura.
        //
        // Consulta feita DENTRO do loop de propósito: o post anterior do mesmo
        // lote já virou 'published' quando chegamos aqui, então dois
        // duplicados reservados juntos são pegos — que é exatamente o caso do
        // incidente (os dois nasceram do mesmo run do enqueue).
        const recentesDaConta = await db
          .select({ id: publications.id, caption: publications.caption })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, pub.socialAccountId),
              ne(publications.id, pub.id),
              inArray(publications.status, ["published", "publishing"]),
              gte(
                publications.createdAt,
                new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * 86_400_000)
              )
            )
          );
        // ── M-202 — AQUI A DUPLICATA NÃO BARRA MAIS. AVISA. ────────────────
        //
        // MANDATO DO FUNDADOR (08/08, verbatim): "o juiz deveria verificar
        // ANTES de puxar o conteúdo pro postador, com isso ia garantir a
        // eficácia de qualidade e evitar ser barrado por qualquer motivo que
        // seja, e também não deixaria as redes sem postagens".
        //
        // Ele está certo, e o erro de design era meu. Barrar AQUI é o pior
        // dos dois mundos: o slot já foi reservado, a mídia já foi renderizada
        // (compute gasto) e não existe mais candidato alternativo — o post
        // morre e NADA entra no lugar. Medido: 06/08 e 08/08 fecharam com ZERO
        // publicações, e um dos barramentos ("criar, segundos, audio,
        // sincronizado") era vocabulário genérico de vídeo com IA, nem
        // duplicata era.
        //
        // Rede social vazia machuca mais que post parecido: o alcance cai e
        // não volta. É a doutrina do M-137 ("agenda nunca fura") que eu
        // atropelei ao transformar uma régua de qualidade em bloqueio terminal.
        //
        // A PREVENÇÃO REAL mudou de lugar: agora acontece na ESCOLHA do
        // candidato (M-202 no radar-autopilot), onde ainda há alternativa — se
        // um candidato repete assunto, o picker pega o próximo em vez de
        // deixar o slot morrer. Aqui fica só o registro, para o dono ver o
        // padrão no card e no log.
        const suspeita = evaluateDuplicateBlock(pub, recentesDaConta);
        if (suspeita) {
          await db
            .update(publications)
            .set({ qualityNotes: suspeita.verdict.reason })
            .where(eq(publications.id, pub.id));
          logger.warn("publish-approved: M-202 semelhança com post recente (PUBLICA mesmo assim)", {
            publicationId: pub.id,
            duplicateOfId: suspeita.verdict.duplicateOfId,
            score: Number(suspeita.verdict.score.toFixed(3)),
            shared: suspeita.verdict.shared,
          });
          // SEM `continue` — de propósito. O post segue para a publicação.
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
        const targetRows = await db
          .select({
            platform: publicationTargets.platform,
            status: publicationTargets.status,
            platformMediaId: publicationTargets.platformMediaId,
          })
          .from(publicationTargets)
          .where(eq(publicationTargets.publicationId, pub.id));
        const alreadyPublished = buildAlreadyPublishedMap(targetRows);
        // AUD-F2 — alvos 'processing' encontrados num retry = envio ARRANCOU num
        // run anterior mas nunca terminou (estado INCERTO). NÃO republicamos
        // nessas redes (risco de duplicata): marcamos 'failed' com aviso.
        const uncertainProcessing = buildUncertainProcessingSet(targetRows);

        // P-0009/T-02 (Playbook §8.18.2, OR4) — a ponte dos tweet-reels do
        // dono: com o regime playbook, o tweet-reel (semente de terceiro do
        // radar, sem origem do produtor) só vai às redes de
        // parametros_marca.ponte_tweet_reel.redes; a rede fora da lista fica
        // 'skipped' com o motivo. Fora do regime, nada muda.
        let ponteRedes: string[] | null = null;
        if (pub.origem !== "produtor" && pub.seedType === "outlier_terceiro") {
          try {
            const [contaPonte] = await db
              .select({ parametrosMarca: socialAccounts.parametrosMarca })
              .from(socialAccounts)
              .where(eq(socialAccounts.id, pub.socialAccountId))
              .limit(1);
            const pm = playbookRegimeFor(pub.userId, contaPonte?.parametrosMarca);
            if (pm) ponteRedes = pm.ponte_tweet_reel.ligada ? pm.ponte_tweet_reel.redes : [];
          } catch (err) {
            logger.warn("[produtor] ponte: parametros_marca não lidos (segue como hoje)", {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        let igMediaId: string | null = null;
        let anyPublished = false;
        let igError: unknown = null;
        // M-142 (review) — erro transitório do Zernio numa rede secundária:
        // se sobrar alvo pendente, a publicação DEFERE (não vira failed).
        let zernioTransient: unknown = null;
        // M-176 — transitório da Meta em rede secundária (mesmo defer do Zernio).
        let secondaryTransient: unknown = null;
        // M-143 (review) — redes que REALMENTE publicaram (pra o e-mail não
        // listar um alvo que ficou pending/failed como se tivesse saído).
        const publishedPlatformList: string[] = [];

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
          // AUD-F2 — alvo 'processing' de um run anterior: estado INCERTO. NÃO
          // republica (poderia duplicar): marca 'failed' com aviso claro e segue.
          // Se for o Instagram, sinaliza igError para a publicação NÃO virar
          // 'published' às cegas (mantém a semântica: IG dita o status final).
          if (uncertainProcessing.has(platform)) {
            await db
              .update(publicationTargets)
              .set({ status: "failed", failureReason: UNCERTAIN_STATE_REASON })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );
            if (platform === "instagram") {
              igError = new Error(UNCERTAIN_STATE_REASON);
            }
            logger.error(
              "publish-approved: alvo em estado INCERTO (processing de run morto) — NÃO republicado",
              { publicationId: pub.id, platform }
            );
            continue;
          }
          // P-0009 (OR4) — rede fora da ponte do tweet-reel → skipped.
          if (ponteRedes && !ponteRedes.includes(redeDaPonte(platform))) {
            await db
              .update(publicationTargets)
              .set({
                status: "skipped",
                failureReason: `ponte do tweet-reel: ${platform} fora de ponte_tweet_reel.redes (Playbook §8.18.2, OR4)`,
              })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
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

          // M-142 — rede publicada VIA ZERNIO (fase 1, uso interno): a conta
          // vive no Zernio e é mapeada por env (ZERNIO_ACCOUNT_<REDE>), sem
          // linha em social_accounts. Escopado ao DONO do Zernio (review:
          // cross-tenant). Presente → pula a resolução do banco.
          const zernioAccountId = zernioAccountIdFor(platform, pub.userId);

          // Resolver a conta conectada da rede.
          // M-175 — 'facebook' usa a CONTA DO INSTAGRAM do post (mesmo User
          // token Meta; o multi-publisher deriva o Page token da Página
          // vinculada). Não existe linha 'facebook' em social_accounts.
          // M-199 — 'instagram_story' idem: mesma conta, mesmo token, mesmo
          // escopo do feed. É rede separada só para ter alvo próprio na
          // publication_targets (índice único publicationId+platform).
          const [account] = zernioAccountId
            ? [undefined]
            : platform === "instagram" ||
                platform === "facebook" ||
                platform === "instagram_story"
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

          if (!account && !zernioAccountId) {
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

          // M-216 — o id da rede sai do try; o UPDATE de sucesso roda FORA dele.
          let mediaId: string | null = null;
          // Fase 15 (M-273) — se o rótulo de IA foi enviado nesta rede.
          const publishReport: PublishReport = { aiLabelSent: null };
          try {
            // AUD-F2 — marca o alvo 'processing' ANTES de bater na rede (guard:
            // só de 'pending'). Se o run morrer no meio da chamada, o target fica
            // 'processing' → o próximo run o trata como estado INCERTO (não
            // republica; ver buildUncertainProcessingSet) em vez de retentar às
            // cegas e arriscar duplicata.
            await db
              .update(publicationTargets)
              .set({ status: "processing" })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform),
                  eq(publicationTargets.status, "pending")
                )
              );

            // Token cifrado em repouso — decifra na hora; NÃO logar.
            // M-142 — via Zernio: a "conta" é o id no Zernio (a auth real é a
            // ZERNIO_API_KEY, lida dentro do client); tokens vazios de
            // propósito (nunca passam por decrypt).
            mediaId = await publishToPlatform(
              platform,
              pub,
              zernioAccountId
                ? {
                    platformAccountId: zernioAccountId,
                    accessToken: "",
                    refreshToken: null,
                  }
                : {
                    platformAccountId: account!.platformAccountId,
                    accessToken: decryptToken(account!.accessToken),
                    refreshToken: account!.refreshToken
                      ? decryptToken(account!.refreshToken)
                      : null,
                  },
              publishReport
            );

          } catch (targetErr) {
            // M-217 — media_publish sem resposta confiável e a Meta não
            // confirmou o status: motivo de estado INCERTO + container (o
            // alvo cai no 'failed' abaixo; nada de defer/retry automático).
            const uncertain =
              targetErr instanceof UncertainPublishError ? targetErr : null;
            const reason = uncertain
              ? uncertainPublishReason(uncertain)
              : targetErr instanceof Error
                ? targetErr.message
                : String(targetErr);
            if (uncertain) {
              logger.error(
                "publish-approved: M-217 — media_publish em estado INCERTO; alvo NÃO será republicado",
                {
                  publicationId: pub.id,
                  platform,
                  containerId: uncertain.containerId,
                  error: uncertain.message,
                }
              );
              await registraAlerta({
                source: "publish-approved",
                severity: "error",
                userId: pub.userId,
                subject: `Publicação no ${platform} em estado incerto — confira antes de reaprovar`,
                html: `<p>A Meta não respondeu de forma confiável ao publicar no <b>${platform}</b> (container <code>${uncertain.containerId}</code>) e o status do container não confirmou nada. O post PODE ter saído. Para não arriscar duplicata, o alvo foi marcado como falha e NÃO será retentado: confira no perfil e só reaprove se ele não estiver lá.</p>`,
              });
            }

            // M-142 (review) — erro TRANSITÓRIO do Zernio (429/5xx/timeout):
            // NÃO marca falha permanente. Reverte o alvo pra 'pending' (o
            // próximo ciclo retenta com o mesmo x-request-id determinístico —
            // idempotente) e sinaliza defer da publicação. Sem isto, um post
            // só-TikTok que tomou 429 ficava irrecuperável.
            if (targetErr instanceof ZernioTransientError) {
              await db
                .update(publicationTargets)
                .set({ status: "pending", failureReason: null })
                .where(
                  and(
                    eq(publicationTargets.publicationId, pub.id),
                    eq(publicationTargets.platform, platform)
                  )
                );
              zernioTransient = targetErr;
              logger.warn("publish-approved: Zernio transitório — alvo devolvido à fila", {
                publicationId: pub.id,
                platform,
              });
              continue;
            }

            // M-176 — erro TRANSITÓRIO da Meta em rede SECUNDÁRIA (Threads/
            // Facebook): mesmo tratamento do Zernio — o alvo volta a 'pending'
            // e a publicação defere; a idempotência por-alvo reprocessa SÓ o
            // faltante. Caso real (22/07): "[100] Invalid parameter" pontual
            // no carrossel do Threads virava failed TERMINAL na 1ª tentativa.
            // Teto de 3 retentativas (marcador no failureReason — sem coluna
            // nova): erro transitório-de-nome mas persistente-de-fato NÃO
            // defere pra sempre.
            const metaCodeSec = getMetaErrorCode(targetErr);
            const isRecoverableSecondary =
              platform !== "instagram" &&
              metaCodeSec !== undefined &&
              !isFatalMetaError(metaCodeSec) &&
              !(targetErr instanceof PlatformUnavailableError);
            if (isRecoverableSecondary) {
              const [prev] = await db
                .select({ failureReason: publicationTargets.failureReason })
                .from(publicationTargets)
                .where(
                  and(
                    eq(publicationTargets.publicationId, pub.id),
                    eq(publicationTargets.platform, platform)
                  )
                )
                .limit(1);
              const prevTries = Number(
                /\[M-176 tentativa (\d+)\]/.exec(prev?.failureReason ?? "")?.[1] ?? 0
              );
              if (prevTries < 3) {
                await db
                  .update(publicationTargets)
                  .set({
                    status: "pending",
                    failureReason: `[M-176 tentativa ${prevTries + 1}] ${reason}`.slice(0, 300),
                  })
                  .where(
                    and(
                      eq(publicationTargets.publicationId, pub.id),
                      eq(publicationTargets.platform, platform)
                    )
                  );
                secondaryTransient = targetErr;
                logger.warn(
                  "publish-approved: M-176 — transitório em rede secundária, alvo devolvido à fila",
                  { publicationId: pub.id, platform, metaCode: metaCodeSec, tentativa: prevTries + 1 }
                );
                continue;
              }
              logger.warn(
                "publish-approved: M-176 — transitório PERSISTIU após 3 retentativas, alvo failed",
                { publicationId: pub.id, platform, metaCode: metaCodeSec }
              );
            }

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
              // M-210 — token morto (190) numa rede com conta PRÓPRIA (Threads):
              // desativa a conta e avisa. Antes: 'failed' mudo — e a rede que
              // mais entrega (72 posts/30d) morreria em silêncio no dia em que
              // o token de 60 dias vencesse. facebook/instagram_story usam a
              // conta do Instagram; o 190 delas é tratado pelo alvo primário.
              if (
                account &&
                deveDesativarContaSecundaria({
                  platform,
                  accountPlatform: account.platform,
                  metaCode: metaCodeSec,
                })
              ) {
                try {
                  await db
                    .update(socialAccounts)
                    .set({ isActive: false })
                    .where(eq(socialAccounts.id, account.id));
                  logger.error(
                    "publish-approved: M-210 — TOKEN INVÁLIDO (190) em rede secundária; conta DESATIVADA, requer reconexão",
                    { publicationId: pub.id, platform, socialAccountId: account.id }
                  );
                } catch (deactivateErr) {
                  logger.error("publish-approved: M-210 — falha ao desativar conta secundária", {
                    platform,
                    error:
                      deactivateErr instanceof Error
                        ? deactivateErr.message
                        : String(deactivateErr),
                  });
                }
                await registraAlerta({
                  source: "publish-approved",
                  severity: "error",
                  userId: pub.userId,
                  subject: `Acesso ao ${platform} expirou — reconecte no painel`,
                  html: `<p>A rede recusou o token do <b>${platform}</b> (erro 190) ao publicar. A conta foi desativada para não acumular falhas; reconecte em <b>Configurações → Conexões</b> para voltar a publicar nessa rede.</p>`,
                });
              }
            }
            continue;
          }

          // M-216 — UPDATE de sucesso FORA do try da rede. A rede JÁ publicou;
          // se o banco falhar aqui, o estado correto é "publicado, id por
          // gravar" — nunca 'failed'. Caso real (15/08/2026): Story publicado
          // gravado como falha porque o UPDATE ("Failed query: update
          // publication_targets…") caiu no catch da rede.
          if (mediaId === null) continue; // impossível (o catch dá continue), defensivo
          // M-217 — a Meta confirmou PUBLISHED no estado incerto, mas o id não
          // foi achado na listagem: é sucesso, gravado sem id (e o dono avisado
          // — métricas desse post não serão coletadas automaticamente).
          const semId = mediaId === MEDIA_ID_NAO_RECUPERADO;
          if (semId) {
            logger.warn(
              "publish-approved: M-217 — publicado (status PUBLISHED) mas sem id recuperado",
              { publicationId: pub.id, platform }
            );
            await registraAlerta({
              source: "publish-approved",
              severity: "warn",
              userId: pub.userId,
              subject: `Post publicado no ${platform} sem id registrado`,
              html: `<p>A resposta da Meta se perdeu ao publicar no <b>${platform}</b>, mas o status do container confirmou que o post SAIU. O id da mídia não foi encontrado na listagem recente, então o alvo foi gravado como publicado sem id (as métricas desse post não serão coletadas automaticamente).</p>`,
            });
          }
          try {
            await db
              .update(publicationTargets)
              .set({
                status: "published",
                platformMediaId: semId ? null : mediaId,
                failureReason: null,
                publishedAt: new Date(),
                // Fase 15 (M-273) — null = post sem avatar (nada a enviar).
                aiLabelSent: publishReport.aiLabelSent,
              })
              .where(
                and(
                  eq(publicationTargets.publicationId, pub.id),
                  eq(publicationTargets.platform, platform)
                )
              );
          } catch (dbErr) {
            const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
            logger.error(
              "publish-approved: M-216 — a rede PUBLICOU mas o banco falhou ao gravar o alvo (NÃO marcado como failed)",
              { publicationId: pub.id, platform, mediaId, error: msg }
            );
            await registraAlerta({
              source: "publish-approved",
              severity: "error",
              userId: pub.userId,
              subject: `Post publicado no ${platform} mas não registrado`,
              html: `<p>A rede <b>${platform}</b> publicou (id <code>${mediaId}</code>) mas o banco falhou ao gravar o alvo: <i>${msg.slice(0, 200)}</i>. O alvo NÃO foi marcado como falha; confira o post na rede.</p>`,
            });
          }

          // Fase 15 (M-273; RB23) — a rede recusou o rótulo de IA e o post com
          // avatar saiu SEM ele (plano B do cliente): o dono fica sabendo.
          if (publishReport.aiLabelSent === false) {
            logger.warn("publish-approved: M-273 — post com avatar saiu SEM o rótulo de IA da rede", {
              publicationId: pub.id,
              platform,
            });
            await registraAlerta({
              source: "publish-approved",
              severity: "warn",
              userId: pub.userId,
              subject: `Post com avatar saiu sem o rótulo de IA no ${platform}`,
              html: `<p>A rede <b>${platform}</b> recusou o campo do rótulo de IA ao criar o post, e o robô publicou sem ele para não perder o horário. O selo "AVATAR DE IA" na tela continua lá, mas o rótulo oficial da rede não foi aplicado. Se acontecer de novo, desligue o envio com <code>AI_LABEL_API=off</code> e marque o rótulo à mão no app.</p>`,
            });
          }

          anyPublished = true;
          publishedPlatformList.push(platform); // M-143 — e-mail honesto
          // P-0009/T-02 (RB45) — a resposta do próprio perfil ao texto do
          // produtor no Threads, com PRODUTOR_THREADS_RESPOSTA (padrão off).
          // Best-effort: falha só loga e o post segue publicado.
          if (
            platform === "threads" &&
            pub.origem === "produtor" &&
            mediaId &&
            !semId &&
            account &&
            envFlagProdutor("PRODUTOR_THREADS_RESPOSTA", false)
          ) {
            const resposta = (pub.conferenciaMarca as { resposta_propria?: string | null } | null)?.resposta_propria;
            if (resposta) {
              try {
                await new ThreadsApiClient(account.platformAccountId, decryptToken(account.accessToken)).publishReply(resposta, mediaId);
              } catch (err) {
                logger.warn("[produtor] resposta própria no Threads falhou (o post segue)", {
                  publicationId: pub.id,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          }
          if (platform === "instagram") igMediaId = semId ? null : mediaId;
          // M-227 — primeiro comentário do próprio perfil (pergunta fechada).
          // Só IG feed via Meta direta (o id do Zernio não é um ig-media-id) e
          // com id recuperado. Best-effort: nunca lança, só loga. Flag
          // FIRST_COMMENT (default OFF) é checada dentro, antes de qualquer rede.
          if (platform === "instagram" && !zernioAccountId && !semId && account) {
            const fc = await maybePostFirstComment({
              mediaId,
              caption: pub.caption,
              accessToken: (() => {
                try {
                  return firstCommentEnabled() ? decryptToken(account.accessToken) : null;
                } catch {
                  return null;
                }
              })(),
            });
            if (fc.status === "posted") {
              logger.info("publish-approved: M-227 — primeiro comentário publicado", {
                publicationId: pub.id,
                commentId: fc.commentId,
              });
            } else if (fc.status === "failed") {
              logger.warn("publish-approved: M-227 — primeiro comentário falhou (post segue publicado)", {
                publicationId: pub.id,
                error: fc.error,
              });
            } else if (fc.status === "skipped") {
              logger.info("publish-approved: M-227 — primeiro comentário pulado", {
                publicationId: pub.id,
                reason: fc.reason,
              });
            }
          }
          logger.info("publish-approved: publicado no alvo", {
            publicationId: pub.id,
            platform,
            format: pub.format,
          });
        }

        // ── Status final da PUBLICAÇÃO ──
        const igInTargets = targets.includes("instagram");
        if (igInTargets && igError) {
          throw igError; // tratado pelo catch abaixo (defer/190/failed)
        }
        // M-142/M-143 (review) — DEFER por transitório do Zernio: roda SEMPRE
        // que sobrar alvo 'pending' recuperável, MESMO que outra rede já tenha
        // publicado. PORQUÊ (regressão do fan-out M-143): com o TikTok nas
        // redes-padrão, o caso comum é IG/Threads/YouTube publicarem e o TikTok
        // tomar 429 (rate-limit da API/limite diário). Antes, o defer só rodava
        // no !anyPublished, então o alvo TikTok ficava 'pending' PARA SEMPRE
        // (publish-approved só reivindica 'approved'). Agora a publicação
        // inteira defere: no próximo ciclo, a idempotência por-alvo
        // (buildAlreadyPublishedMap) pula as redes já publicadas e só o TikTok
        // é reprocessado (mesmo x-request-id determinístico — sem duplicar).
        // M-176 — o defer por-alvo vale pro Zernio E pra transitório da Meta
        // em rede secundária (Threads/Facebook): mesmo mecanismo, mesma
        // idempotência (só o alvo pending reprocessa no próximo ciclo).
        if (zernioTransient || secondaryTransient) {
          const retryAt = new Date(Date.now() + NETWORK_TIMEOUT_DEFER_MS);
          await revertProcessingTargets(pub.id);
          await db
            .update(publications)
            .set({ status: "approved", scheduledFor: retryAt })
            .where(eq(publications.id, pub.id));
          deferred++;
          logger.warn(
            "publish-approved: transitório — alvo pendente reprocessa no próximo ciclo",
            {
              publicationId: pub.id,
              anyPublished,
              via: zernioTransient ? "zernio" : "meta-secundaria (M-176)",
              retryAt: retryAt.toISOString(),
            }
          );
          continue;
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
              // M-143 (review) — só as redes que REALMENTE publicaram (não a
              // lista de alvos): um TikTok que ficou 'pending' por 429 não
              // pode aparecer no e-mail de sucesso como se tivesse saído.
              const publishedPlatforms = (
                publishedPlatformList.length > 0 ? publishedPlatformList : targets
              )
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

              const firstPub = publishedPlatformList[0] ?? targets[0] ?? "instagram";
              const firstPlatform = platformLabels[firstPub] ?? firstPub;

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
            // AUD-F2 (review) — o 429 GARANTE que o alvo em voo não publicou:
            // reverte 'processing'→'pending' senão o retry o marcaria como
            // "estado incerto" e falharia um defer legítimo.
            await revertProcessingTargets(pub.id, msg);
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

        // ── M-83: mídia ainda processando no IG (#601/9007) — janela de corrida
        // (container FINISHED mas media_publish "Media ID not available"). NÃO é
        // falha: devolve SÓ este reel à fila com defer curto e SEGUE o lote (não é
        // saturação de API — os outros posts podem publicar normalmente).
        if (metaCode !== undefined && isMediaNotReadyMetaError(metaCode)) {
          const retryAt = new Date(Date.now() + MEDIA_NOT_READY_DEFER_MS);
          try {
            // AUD-F2 (review) — mídia não pronta = comprovadamente NÃO publicou:
            // reverte 'processing'→'pending' pro retry não virar falso-incerto.
            await revertProcessingTargets(pub.id, msg);
            await db
              .update(publications)
              .set({ status: "approved", scheduledFor: retryAt })
              .where(eq(publications.id, pub.id));
          } catch (revertErr) {
            logger.error(
              "publish-approved: falha ao devolver reel à fila (media not ready)",
              {
                error:
                  revertErr instanceof Error
                    ? revertErr.message
                    : String(revertErr),
              }
            );
          }
          deferred++;
          logger.warn(
            "publish-approved: mídia ainda processando na Meta — reel devolvido à fila",
            { publicationId: pub.id, metaCode, retryAt: retryAt.toISOString() }
          );
          continue; // SEGUE o lote (não interrompe — só esta mídia espera)
        }

        // ── M-217: media_publish em estado INCERTO (sem resposta confiável e a
        // Meta não confirmou o status do container). ANTES do timeout: aqui o
        // post PODE ter saído — sem defer, sem retry automático. O alvo já foi
        // gravado 'failed' com o motivo e o alerta já saiu no fan-out.
        if (error instanceof UncertainPublishError) {
          failed++;
          const reason = uncertainPublishReason(error);
          try {
            await db
              .update(publications)
              .set({ status: "failed", failureReason: reason })
              .where(eq(publications.id, pub.id));
          } catch (updateError) {
            logger.error("publish-approved: falha ao gravar status 'failed' (M-217)", {
              publicationId: pub.id,
              error:
                updateError instanceof Error
                  ? updateError.message
                  : String(updateError),
            });
          }
          logger.error("publish-approved: M-217 — publicação em estado INCERTO, NÃO deferida", {
            publicationId: pub.id,
            containerId: error.containerId,
          });
          continue;
        }

        // ── AUD-F2 (review): TIMEOUT DE REDE (AbortSignal.timeout) — transitório.
        // O DOMException 'TimeoutError' não carrega metaErrorCode, então sem este
        // guard caía no fallthrough e virava 'failed' definitivo. Defer curto e
        // segue o lote (não é saturação: só esta chamada pendurou).
        if (metaCode === undefined && isNetworkTimeoutError(error)) {
          const retryAt = new Date(Date.now() + NETWORK_TIMEOUT_DEFER_MS);
          try {
            // M-217 — o comentário antigo dizia que, se o post tivesse saído,
            // "a Meta devolve erro de container consumido" no retry. FALSO: o
            // retry cria um container NOVO e publicava em dobro. Desde o M-217
            // o timeout do media_publish vira UncertainPublishError (tratado
            // acima, sem defer); o que chega aqui é timeout de criação/status
            // de container — nada foi publicado, o defer é seguro.
            await revertProcessingTargets(pub.id, msg);
            await db
              .update(publications)
              .set({ status: "approved", scheduledFor: retryAt })
              .where(eq(publications.id, pub.id));
          } catch (revertErr) {
            logger.error(
              "publish-approved: falha ao devolver item à fila (timeout de rede)",
              {
                error:
                  revertErr instanceof Error
                    ? revertErr.message
                    : String(revertErr),
              }
            );
          }
          deferred++;
          logger.warn(
            "publish-approved: timeout de rede na Meta — item devolvido à fila",
            { publicationId: pub.id, retryAt: retryAt.toISOString() }
          );
          continue;
        }

        // ── Token morto (190): AUD-F2 — antes de DESATIVAR a conta (o que trava
        // toda a geração dela), tenta UMA renovação do token de longa duração.
        // Em SUCESSO: grava o token novo (cifrado) + expiração, devolve ESTA
        // publicação à fila (defer curto) e NÃO desativa. Em FALHA (ou envs
        // ausentes): comportamento antigo (desativa + failed).
        if (metaCode === 190) {
          const metaAppId = process.env.META_APP_ID;
          const metaAppSecret = process.env.META_APP_SECRET;
          const hasAppCredentials = Boolean(metaAppId && metaAppSecret);

          let refreshSucceeded = false;
          let newToken: string | null = null;
          let newExpiresAt: Date | null = null;

          if (hasAppCredentials) {
            try {
              // Carrega a conta para pegar o token atual (cifrado em repouso).
              const [account] = await db
                .select()
                .from(socialAccounts)
                .where(eq(socialAccounts.id, pub.socialAccountId))
                .limit(1);
              // M-117 — conta desconectada (soft) não tem token pra renovar;
              // segue direto pro caminho de desativação/falha do post.
              if (account && account.isActive && account.accessToken) {
                const result = await refreshLongLivedToken({
                  currentToken: decryptToken(account.accessToken),
                  metaAppId: metaAppId!,
                  metaAppSecret: metaAppSecret!,
                });
                newToken = result.accessToken;
                newExpiresAt = result.expiresAt;
                refreshSucceeded = true;
              }
            } catch (refreshErr) {
              // NÃO logar o token; só o erro. Cai no caminho de desativação.
              logger.warn(
                "publish-approved: refresh do token após 190 FALHOU — vai desativar a conta",
                {
                  socialAccountId: pub.socialAccountId,
                  error:
                    refreshErr instanceof Error
                      ? refreshErr.message
                      : String(refreshErr),
                }
              );
            }
          }

          const action = decideOn190({ hasAppCredentials, refreshSucceeded });

          if (action === "defer" && newToken && newExpiresAt) {
            // Token renovado: grava cifrado + devolve a publicação à fila. O
            // `continue` fica DENTRO do try (review AUD-F2): se a persistência
            // falhar, NÃO podemos fingir que o defer aconteceu — caímos no
            // fallthrough 'failed' abaixo (SEM desativar a conta: o token pode
            // até ter sido gravado; desativar seria punir uma conta saudável).
            const retryAt = new Date(Date.now() + TOKEN_REFRESHED_DEFER_MS);
            try {
              await db
                .update(socialAccounts)
                .set({
                  accessToken: encryptToken(newToken),
                  tokenExpiresAt: newExpiresAt,
                })
                .where(eq(socialAccounts.id, pub.socialAccountId));
              // O 190 garante que o alvo em voo NÃO publicou — reverte
              // 'processing'→'pending' pro retry não virar falso-incerto.
              await revertProcessingTargets(pub.id, msg);
              await db
                .update(publications)
                .set({ status: "approved", scheduledFor: retryAt })
                .where(eq(publications.id, pub.id));
              deferred++;
              logger.warn(
                "publish-approved: token renovado após 190 — publicação devolvida à fila",
                {
                  publicationId: pub.id,
                  socialAccountId: pub.socialAccountId,
                  retryAt: retryAt.toISOString(),
                }
              );
              continue; // NÃO desativa, NÃO conta como failed
            } catch (persistErr) {
              logger.error(
                "publish-approved: falha ao persistir defer do 190 — item cai para 'failed' (conta NÃO desativada)",
                {
                  socialAccountId: pub.socialAccountId,
                  error:
                    persistErr instanceof Error
                      ? persistErr.message
                      : String(persistErr),
                }
              );
              // cai no fallthrough failed++ abaixo (sem desativar).
            }
          } else {
            // action === 'deactivate' (envs ausentes OU refresh falhou):
            // comportamento antigo — desativa a conta (exige reconexão).
            try {
              await db
                .update(socialAccounts)
                .set({ isActive: false })
                .where(eq(socialAccounts.id, pub.socialAccountId));
              logger.error(
                "publish-approved: TOKEN INVÁLIDO — refresh tentado e FALHOU (ou credenciais do app ausentes); conta social DESATIVADA, requer reconexão no dashboard",
                { socialAccountId: pub.socialAccountId, hasAppCredentials }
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

/**
 * M-205 — O CRON de 10min. Casca fina: só invoca a task de trabalho.
 *
 * `triggerAndWait` para o run do cron espelhar o resultado real — se o ciclo
 * falhar, o cron falha junto e aparece no painel, em vez de marcar sucesso
 * sobre um trabalho que não aconteceu.
 *
 * M-224 — antes de disparar o filho, uma query leve (LIMIT 1) checa se HÁ
 * trabalho: linha 'publishing' (Passo 0 pode precisar recuperar) ou 'approved'
 * com horário vencido (ou sem horário) — o mesmo critério da reserva do Passo
 * 1. Fila vazia → retorna sem disparar o run filho (antes: um run ocioso a cada
 * 10min, 144/dia, consumindo cota do plano free). Se a própria checagem falhar,
 * dispara o filho como antes (nunca deixa de publicar por causa do atalho).
 */
export const publishApprovedTask = schedules.task({
  id: "publish-approved",
  cron: "*/10 * * * *",
  run: async () => {
    try {
      const now = new Date();
      const pendente = await db
        .select({ id: publications.id })
        .from(publications)
        .where(
          or(
            eq(publications.status, "publishing"),
            and(
              eq(publications.status, "approved"),
              or(
                isNull(publications.scheduledFor),
                lte(publications.scheduledFor, now)
              ),
              // M-239 — fila segurada do dono não acorda o ciclo à toa.
              xTrendsHoldExclusion()
            )
          )
        )
        .limit(1);
      if (pendente.length === 0) {
        logger.info("publish-approved: fila vazia — ciclo pulado (M-224)");
        return {
          published: 0,
          failed: 0,
          deferred: 0,
          recovered: 0,
          pausedNoPlan: 0,
          skipped: true,
        };
      }
    } catch (checkErr) {
      logger.warn(
        "publish-approved: checagem de fila falhou — disparando ciclo mesmo assim",
        {
          error:
            checkErr instanceof Error ? checkErr.message : String(checkErr),
        }
      );
    }
    const r = await publishApprovedRunTask.triggerAndWait();
    if (!r.ok) throw new Error(`ciclo de publicação falhou: ${JSON.stringify(r.error)}`);
    return r.output;
  },
});
