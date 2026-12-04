// trigger/comment-dm.ts
//
// M-114 #comment-to-DM — o CRON do funil comentário→direct.
//
// A cada 15min: para cada conta ativa que OPTOU pelo funil (comment_dm_enabled),
// varre os posts recentes (janela quente 3d / fria 30d) que têm dm_keyword + trackedUrl + status
// published, lê os comentários (reuso do comment-replier.fetchComments) e, pra
// cada comentário que casa a keyword e AINDA não recebeu DM (idempotência via
// dm_replies), envia o link REAL no direct (Instagram Private Replies) e grava a
// linha. Opcionalmente responde o comentário público com "te chamei no direct".
//
// INVERSÃO DE HONESTIDADE (M-114): a promessa de DM na legenda foi escrita pelo
// MOTOR (enqueue-content), não pela IA — e só em posts com entrega GARANTIDA.
// Este cron é o outro lado do contrato: a ENTREGA que torna a promessa honesta.
//
// FALHA GRACIOSA (cron): permissão ausente (instagram_manage_messages) NÃO
// derruba a task — loga acionável por conta e segue. Rate-limit da Meta encerra
// o ciclo (próximo retoma). O accessToken NUNCA é logado.
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, gte, lt, isNotNull, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, dmReplies } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import {
  fetchComments,
  postCommentReply,
} from "../src/engagement/comment-replier.js";
import {
  matchesKeyword,
  buildDmMessage,
  sendPrivateReply,
} from "../src/engagement/comment-dm.js";
// P-0008/T-04 — conserto da gravação do comentário→DM (§8.17.1).
import {
  semLinhaGravada,
  atenderComReserva,
  corteDaReservaIncerta,
  contaNoTeto,
  type DmStore,
  type Classificador,
} from "../src/engagement/dm-dispatch.js";
import { registraAlerta } from "../src/notifications/alert-log.js";
import {
  getMetaErrorCode,
  getMetaErrorSubcode,
  isRateLimitMetaError,
} from "../src/publish/error-classifier.js";
import { envFlag } from "../src/config/env.js";
import {
  fetchMediaCommentCounts,
  precisaBuscarComentarios,
  deveResponderComentariosNoCiclo,
} from "../src/engagement/comment-cycle.js";
import { runReplyComments } from "./reply-comments.js";

/**
 * Janelas de varredura (M-117b — pedido do fundador: 7d → 30d).
 *
 * QUENTE (todo ciclo de 15min): posts dos últimos 3 dias — onde ~90% dos
 * comentários nascem. FRIA (só no ciclo :00 de cada hora): posts de até 30
 * dias — comentário NOVO em post antigo ainda é atendível (o limite de 7 dias
 * da Meta vale pra idade do COMENTÁRIO, não do post; e o cron pega comentário
 * fresco em minutos). O split existe pra caber no rate limit da Graph:
 * varrer 30 posts a cada 15min estouraria o orçamento de chamadas da conta.
 */
const HOT_WINDOW_DAYS = 3;
const HOT_PUBLICATIONS_PER_ACCOUNT = 10;
const COLD_WINDOW_DAYS = 30;
const COLD_PUBLICATIONS_PER_ACCOUNT = 30;
/** Teto de DMs por conta POR EXECUÇÃO (parece humano + suaviza rate limit). */
const MAX_DMS_PER_RUN = 10;

/**
 * Códigos Meta de permissão ausente — aqui o problema é
 * instagram_manage_messages não concedida (espelha os códigos do reply-comments:
 * 3/10/200/803 cobrem permissão/OAuth ausente na família da Graph API).
 */
const PERMISSION_ERROR_CODES = new Set([3, 10, 200, 803]);

/**
 * M-224 — prazo (desde o início do run) para as respostas a comentários
 * encerrarem: folga sob o maxDuration global de 300s do trigger.config.
 */
const REPLY_DEADLINE_MS = 240_000;

/**
 * P-0008/T-04 (D2) — a dm_replies pelo Drizzle, para o atendimento com reserva.
 */
const dmStore: DmStore = {
  async reservar(r) {
    const rows = await db
      .insert(dmReplies)
      .values({
        commentId: r.commentId,
        publicationId: r.publicationId,
        userId: r.userId,
        commentUsername: r.commentUsername,
        status: "enviando",
      })
      .onConflictDoNothing({ target: dmReplies.commentId })
      .returning({ id: dmReplies.id });
    return rows[0]?.id ?? null;
  },
  async concluir(id, campos) {
    await db.update(dmReplies).set(campos).where(eq(dmReplies.id, id));
  },
  async liberar(id) {
    await db
      .delete(dmReplies)
      .where(and(eq(dmReplies.id, id), eq(dmReplies.status, "enviando")));
  },
};

const classificadorDm: Classificador = {
  codigo: getMetaErrorCode,
  subcodigo: getMetaErrorSubcode,
  ehRateLimit: isRateLimitMetaError,
  ehPermissao: (code) => PERMISSION_ERROR_CODES.has(code),
};

/**
 * P-0008/T-04 (D9) — no ciclo :00, reserva 'enviando' com mais de 1 h vira
 * 'incerto' (a DM pode ter saído e a gravação do resultado falhou) e o dono
 * recebe um alerta. 'incerto' nunca reenvia e não conta como entrega nem como
 * falha. Nunca lança.
 */
async function marcarReservasIncertas(agora: Date): Promise<number> {
  try {
    const rows = await db
      .update(dmReplies)
      .set({
        status: "incerto",
        failReason:
          "reserva 'enviando' com mais de 1 h: a DM pode ter saído e a gravação do resultado falhou (não reenvia)",
      })
      .where(
        and(
          eq(dmReplies.status, "enviando"),
          lt(dmReplies.sentAt, corteDaReservaIncerta(agora))
        )
      )
      .returning({ commentId: dmReplies.commentId, userId: dmReplies.userId });
    const porDono = new Map<string, number>();
    for (const r of rows) porDono.set(r.userId, (porDono.get(r.userId) ?? 0) + 1);
    for (const [userId, n] of porDono) {
      await registraAlerta({
        source: "comment-dm",
        severity: "warn",
        userId,
        subject: `Comentário→DM: ${n} envio(s) em estado incerto (não serão reenviados)`,
        html: `<p>${n} DM(s) ficaram sem o resultado gravado por mais de 1 hora. A mensagem pode ter saído. O robô não reenvia esses comentários; confira o direct se quiser.</p>`,
      });
    }
    return rows.length;
  } catch (err) {
    logger.warn("comment-dm: D9 — varredura das reservas incertas falhou (segue)", {
      error: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}

/**
 * comment-dm — funil comentário→direct (M-114).
 *
 * M-224 — também é o RELÓGIO do reply-comments (que deixou de ser
 * schedules.task para liberar um dos 10 schedules do plano free): no fim do
 * ciclo, em try/catch isolado, roda as respostas a comentários — a cada 2h por
 * padrão (hora UTC par, ciclo :00), ou todo ciclo com REPLY_COMMENTS_FAST=on.
 * Erro nas respostas NUNCA derruba o DM.
 *
 * Returns: { sent, failed, permissionDenied, publicReplied, prefiltered, replies }
 */
export const commentDmTask = schedules.task({
  id: "comment-dm",
  cron: "*/15 * * * *",
  run: async (payload) => {
    // Ciclo :00 de cada hora = varredura FRIA (30d); demais ciclos = QUENTE (3d).
    const coldSweep = payload.timestamp.getUTCMinutes() < 15;
    const windowDays = coldSweep ? COLD_WINDOW_DAYS : HOT_WINDOW_DAYS;
    const pubsPerAccount = coldSweep
      ? COLD_PUBLICATIONS_PER_ACCOUNT
      : HOT_PUBLICATIONS_PER_ACCOUNT;
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    // Resposta pública "te chamei no direct" é default ON; desliga com
    // COMMENT_DM_PUBLIC_REPLY=off.
    const publicReplyEnabled = process.env.COMMENT_DM_PUBLIC_REPLY !== "off";
    // M-224 — pré-filtro por comments_count. Default ON; "off" volta ao antigo.
    const prefilterEnabled = envFlag("COMMENTS_COUNT_PREFILTER", true);
    const startedAt = Date.now();

    // P-0008/T-04 (D9) — no ciclo :00, reservas antigas viram 'incerto'.
    const incertos = coldSweep ? await marcarReservasIncertas(new Date()) : 0;

    // Só Instagram (Private Replies são da Graph API do IG) E só contas que
    // optaram pelo funil (comment_dm_enabled=true).
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram"),
          // ALTO (review M-114): o toggle NÃO filtra aqui — desligar vale pra
          // POSTS NOVOS (o enqueue para de appendar); posts JÁ publicados com o
          // convite na legenda continuam sendo atendidos (promessa publicada é
          // dívida — ignorá-la quebraria a honestidade). O filtro real é a
          // publication ter dm_keyword.
        )
      );

    let sent = 0;
    let failed = 0;
    let permissionDenied = 0;
    let publicReplied = 0;
    let prefiltered = 0;
    // M-224 — rate-limit da Meta neste ciclo: as respostas ficam para o próximo.
    let rateLimited = false;

    outer: for (const account of accounts) {
      let dmsThisRun = 0;
      try {
        const token = decryptToken(account.accessToken);
        // igUserId da conta = platformAccountId (o {ig-user-id} do endpoint).
        const igUserId = account.platformAccountId;

        // Posts do funil: dm_keyword + trackedUrl + published + na janela.
        const pubs = await db
          .select({
            id: publications.id,
            userId: publications.userId,
            platformMediaId: publications.platformMediaId,
            dmKeyword: publications.dmKeyword,
            trackedUrl: publications.trackedUrl,
          })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              eq(publications.status, "published"),
              isNotNull(publications.platformMediaId),
              isNotNull(publications.dmKeyword),
              isNotNull(publications.trackedUrl),
              gte(publications.publishedAt, since)
            )
          )
          .orderBy(desc(publications.publishedAt))
          .limit(pubsPerAccount);
        if (pubs.length === 0) continue;

        // M-224 — 1 chamada por conta; null (falha) → busca tudo, como antes.
        const counts = prefilterEnabled
          ? await fetchMediaCommentCounts(igUserId, token)
          : null;

        for (const pub of pubs) {
          if (dmsThisRun >= MAX_DMS_PER_RUN) break;
          if (!pub.platformMediaId || !pub.dmKeyword || !pub.trackedUrl) {
            continue;
          }
          if (!precisaBuscarComentarios(counts, pub.platformMediaId)) {
            prefiltered++;
            continue;
          }

          let comments;
          try {
            comments = await fetchComments(pub.platformMediaId, token, 100);
          } catch (err) {
            const code = getMetaErrorCode(err);
            if (code !== undefined && PERMISSION_ERROR_CODES.has(code)) {
              permissionDenied++;
              logger.error(
                "comment-dm: permissão ausente — adicione instagram_manage_messages e reconecte o Instagram; conta pulada",
                { socialAccountId: account.id, metaCode: code }
              );
              continue outer; // próxima conta
            }
            if (code !== undefined && isRateLimitMetaError(code)) {
              logger.warn("comment-dm: rate-limit da Meta — encerrando ciclo", {
                metaCode: code,
              });
              rateLimited = true;
              break outer; // encerra a execução inteira
            }
            throw err;
          }

          // Comentários que casam a keyword do post.
          const ownUsername = (account.platformUsername ?? "").toLowerCase();
          const matched = comments.filter(
            (c) =>
              matchesKeyword(c.text, pub.dmKeyword!) &&
              // review M-114 — comentário do PRÓPRIO dono não dispara DM pra
              // si (gasta cota e o "te chamei no direct" público fica estranho).
              (c.username ?? "").toLowerCase() !== ownUsername
          );
          if (matched.length === 0) continue;

          // P-0008/T-04 (D1) — idempotência por QUALQUER linha gravada:
          // enviando, sent, failed ou incerto. Antes só 'sent' contava, e o
          // comentário que falhou voltava a cada ciclo (RB89).
          const ids = matched.map((c) => c.id);
          const already = await db
            .select({ commentId: dmReplies.commentId })
            .from(dmReplies)
            .where(inArray(dmReplies.commentId, ids));
          const pendentes = semLinhaGravada(
            matched,
            already.map((r) => r.commentId)
          );

          const dmMessage = buildDmMessage(pub.trackedUrl);

          for (const comment of pendentes) {
            if (dmsThisRun >= MAX_DMS_PER_RUN) break;

            // P-0008/T-04 (D2 + D9) — reserva 'enviando' ANTES de chamar a
            // Meta (onConflictDoNothing + returning): só envia se a reserva
            // voltou; o resultado ATUALIZA a mesma linha (sent/failed), nunca
            // insere outra. Gravação que falha depois do envio deixa a linha
            // 'enviando' e o comentário nunca é reenviado (vira 'incerto').
            const r = await atenderComReserva(
              {
                commentId: comment.id,
                publicationId: pub.id,
                userId: pub.userId,
                commentUsername: comment.username ?? null,
              },
              dmStore,
              // D4 — os dois ids da Meta, separados.
              () => sendPrivateReply(igUserId, comment.id, dmMessage, token),
              classificadorDm,
              (msg, extra) => logger.error(`comment-dm: ${msg}`, extra)
            );

            if (r.tipo === "ja_reservado") continue;
            // P-0008/T-04 (D6) — o teto de 10 por execução conta tentativas.
            if (contaNoTeto(r)) dmsThisRun++;
            if (r.tipo === "permissao") {
              permissionDenied++;
              logger.error(
                "comment-dm: permissão ausente ao enviar DM — adicione instagram_manage_messages e reconecte o Instagram; conta pulada",
                { socialAccountId: account.id, metaCode: r.metaCode, metaSubcode: r.metaSubcode }
              );
              continue outer; // próxima conta
            }
            if (r.tipo === "rate_limit") {
              logger.warn("comment-dm: rate-limit ao enviar DM — encerrando ciclo", {
                metaCode: r.metaCode,
              });
              rateLimited = true;
              break outer;
            }
            if (r.tipo === "falhou") {
              // Falha "real" de envio: a reserva virou 'failed' com o motivo,
              // o código e o subcódigo; o comentário não volta (D1).
              failed++;
              logger.error("comment-dm: falha ao enviar DM", {
                socialAccountId: account.id,
                commentId: comment.id,
                metaCode: r.metaCode,
                metaSubcode: r.metaSubcode,
                gravado: r.gravado,
              });
              continue;
            }

            sent++;
            logger.info("comment-dm: link enviado no direct", {
              socialAccountId: account.id,
              publicationId: pub.id,
              commentId: comment.id,
              gravado: r.gravado,
            });
            // A resposta pública só sai com o 'sent' gravado (RB88).
            if (!r.gravado) continue;

            // Resposta pública curta (opcional, default ON): sinaliza que o
            // direct foi enviado. Best-effort — falha aqui NÃO desfaz o DM nem
            // muda a idempotência (o DM já saiu e está gravado).
            if (publicReplyEnabled) {
              try {
                await postCommentReply(
                  comment.id,
                  "te chamei no direct 📩",
                  token
                );
                publicReplied++;
              } catch (err) {
                logger.warn(
                  "comment-dm: falha na resposta pública (DM já enviado, segue)",
                  {
                    commentId: comment.id,
                    error: err instanceof Error ? err.message : String(err),
                  }
                );
              }
            }
          }
        }
      } catch (error) {
        failed++;
        logger.error("comment-dm: falha ao processar conta", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // M-224 — respostas a comentários (ex-schedule reply-comments). Isolado:
    // qualquer erro aqui só loga — o DM do ciclo já foi feito e reportado.
    let replies: Awaited<ReturnType<typeof runReplyComments>> | null = null;
    if (
      !rateLimited &&
      deveResponderComentariosNoCiclo(
        payload.timestamp,
        envFlag("REPLY_COMMENTS_FAST", false)
      )
    ) {
      try {
        replies = await runReplyComments({
          deadline: startedAt + REPLY_DEADLINE_MS,
        });
      } catch (err) {
        logger.error("comment-dm: falha no ciclo de respostas (DM segue ok)", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const result = {
      sent,
      failed,
      permissionDenied,
      publicReplied,
      prefiltered,
      // P-0008/T-04 (D9) — reservas que viraram 'incerto' neste ciclo.
      incertos,
      replies,
    };
    logger.info("comment-dm: concluído", result);
    return result;
  },
});
