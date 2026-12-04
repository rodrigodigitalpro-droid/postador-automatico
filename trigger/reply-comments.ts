// trigger/reply-comments.ts
import { task, logger } from "@trigger.dev/sdk";
import { randomUUID } from "node:crypto";
import { and, eq, gte, isNotNull, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  publications,
  socialAccounts,
  commentReplies,
  dmReplies,
} from "../src/db/schema.js";
// P-0008/T-04 (D10) — não responder em público o comentário do funil DM.
import { semComentarioDoFunilDm } from "../src/engagement/dm-dispatch.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { loadActiveStrategy } from "../src/orchestration/strategy-loader.js";
import {
  fetchComments,
  generateCommentReply,
  postCommentReply,
  shouldReplyToComment,
} from "../src/engagement/comment-replier.js";
import {
  getMetaErrorCode,
  isRateLimitMetaError,
} from "../src/publish/error-classifier.js";
import { envFlag } from "../src/config/env.js";
import { cannedReplyFor } from "../src/engagement/canned-reply.js";
import {
  fetchMediaCommentCounts,
  precisaBuscarComentarios,
} from "../src/engagement/comment-cycle.js";

/** Posts recentes a monitorar por conta (janela de 7 dias). */
const PUBLICATIONS_PER_ACCOUNT = 10;
const WINDOW_DAYS = 7;
/** Teto de respostas por conta POR EXECUÇÃO (suaviza rate limit + parece humano). */
const MAX_REPLIES_PER_RUN = 8;

/** Códigos Meta de permissão ausente (instagram_manage_comments não concedida). */
const PERMISSION_ERROR_CODES = new Set([3, 10, 200, 803]);

/** Resultado de um ciclo de respostas. */
export interface ReplyCommentsResult {
  replied: number;
  skipped: number;
  failed: number;
  permissionDenied: number;
  canned: number;
  prefiltered: number;
}

/**
 * reply-comments — Community manager IA (v4.0 Sprint 3).
 *
 * M-224 — deixou de ser schedules.task (plano free: 10/10 schedules). A lógica
 * é esta função, chamada no fim do ciclo do comment-dm (cadência de 2h por
 * padrão; ver deveResponderComentariosNoCiclo). A task NORMAL "reply-comments"
 * abaixo continua existindo para disparo manual/API.
 *
 * Para cada conta ativa, lê os comentários dos posts dos últimos
 * 7 dias e responde no TOM DA MARCA (voz da estratégia ativa). Idempotente
 * via tabela comment_replies (uniqueIndex em commentId):
 *   'replied' → resposta publicada | 'skipped' → IA decidiu não responder
 * Falha de infra NÃO grava → o comentário é retentado no próximo ciclo.
 *
 * Permissão ausente (instagram_manage_comments) NÃO derruba a task: loga
 * error por conta e segue — o recurso liga sozinho quando a permissão chegar.
 * Rate-limit da Meta interrompe a execução inteira (próximo ciclo retoma).
 *
 * `deadline` (epoch ms, opcional): quando chamado de dentro do comment-dm, para
 * de processar ao passar do prazo — o run hospedeiro não pode estourar o
 * maxDuration por causa das respostas.
 *
 * O accessToken NUNCA é logado.
 */
export async function runReplyComments(opts?: {
  deadline?: number;
}): Promise<ReplyCommentsResult> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

  // v4.2: comentários são respondidos só no Instagram (Graph API);
  // conexões de outras redes não entram aqui.
  const accounts = await db
    .select()
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.isActive, true),
        eq(socialAccounts.platform, "instagram")
      )
    );

  let replied = 0;
  let skipped = 0;
  let failed = 0;
  let permissionDenied = 0;
  let canned = 0;
  let prefiltered = 0;
  // M-224 — resposta pronta (sem LLM) para emoji/elogio curto. Default OFF.
  const cannedEnabled = envFlag("COMMENT_REPLY_CANNED", false);
  // M-224 — pré-filtro por comments_count. Default ON; "off" volta ao antigo.
  const prefilterEnabled = envFlag("COMMENTS_COUNT_PREFILTER", true);
  const passouDoPrazo = () =>
    opts?.deadline !== undefined && Date.now() > opts.deadline;

  outer: for (const account of accounts) {
    let repliesThisRun = 0;
    try {
      const token = decryptToken(account.accessToken);
      const strategy = await loadActiveStrategy(account.userId);
      const niche = account.nicho ?? "conteúdo digital";

      const pubs = await db
        .select({
          id: publications.id,
          caption: publications.caption,
          platformMediaId: publications.platformMediaId,
          // P-0008/T-04 (D10) — a palavra do funil comentário→DM do post.
          dmKeyword: publications.dmKeyword,
        })
        .from(publications)
        .where(
          and(
            eq(publications.socialAccountId, account.id),
            eq(publications.status, "published"),
            isNotNull(publications.platformMediaId),
            gte(publications.publishedAt, since)
          )
        )
        .orderBy(desc(publications.publishedAt))
        .limit(PUBLICATIONS_PER_ACCOUNT);
      if (pubs.length === 0) continue;

      // M-224 — 1 chamada por conta; null (falha) → busca tudo, como antes.
      const counts = prefilterEnabled
        ? await fetchMediaCommentCounts(account.platformAccountId, token)
        : null;

      for (const pub of pubs) {
        if (repliesThisRun >= MAX_REPLIES_PER_RUN) break;
        if (passouDoPrazo()) {
          logger.warn("reply-comments: prazo do ciclo atingido — encerrando", {
            replied,
          });
          break outer;
        }
        if (!pub.platformMediaId) continue;
        if (!precisaBuscarComentarios(counts, pub.platformMediaId)) {
          prefiltered++;
          continue;
        }

        let comments;
        try {
          comments = await fetchComments(pub.platformMediaId, token);
        } catch (err) {
          const code = getMetaErrorCode(err);
          if (code !== undefined && PERMISSION_ERROR_CODES.has(code)) {
            permissionDenied++;
            logger.error(
              "reply-comments: permissão instagram_manage_comments ausente — conta pulada",
              { socialAccountId: account.id, metaCode: code }
            );
            continue outer; // próxima conta
          }
          if (code !== undefined && isRateLimitMetaError(code)) {
            logger.warn("reply-comments: rate-limit da Meta — encerrando ciclo", {
              metaCode: code,
            });
            break outer; // encerra a execução inteira
          }
          throw err;
        }

        const elegiveis = comments.filter((c) =>
          shouldReplyToComment(c, account.platformUsername)
        );
        if (elegiveis.length === 0) continue;

        // P-0008/T-04 (D10) — o comentário do funil DM (casa a dm_keyword do
        // post ou já tem linha em dm_replies) é do comment-dm: pula sem gravar,
        // ANTES de gerar resposta. Sem isto saíam duas respostas públicas.
        const comLinhaDm = await db
          .select({ commentId: dmReplies.commentId })
          .from(dmReplies)
          .where(inArray(dmReplies.commentId, elegiveis.map((c) => c.id)));
        const candidates = semComentarioDoFunilDm(
          elegiveis,
          pub.dmKeyword,
          comLinhaDm.map((r) => r.commentId)
        );
        if (candidates.length === 0) continue;

        // Idempotência: descarta comentários já processados.
        const ids = candidates.map((c) => c.id);
        const processed = await db
          .select({ commentId: commentReplies.commentId })
          .from(commentReplies)
          .where(inArray(commentReplies.commentId, ids));
        const processedSet = new Set(processed.map((p) => p.commentId));

        for (const comment of candidates) {
          if (repliesThisRun >= MAX_REPLIES_PER_RUN) break;
          if (passouDoPrazo()) break outer;
          if (processedSet.has(comment.id)) continue;

          // M-224 — comentário trivial com a flag ligada: resposta pronta
          // (já passou pela trava anti-slop), sem gastar cota do Gemini.
          const pronta = cannedEnabled
            ? cannedReplyFor(comment.text, comment.id)
            : null;
          if (pronta) canned++;
          const generation = pronta
            ? ({ kind: "reply", text: pronta } as const)
            : await generateCommentReply({
                comment,
                postCaption: pub.caption,
                niche,
                strategy,
              });

          if (generation.kind === "unavailable") {
            // Infra indisponível: não grava — retenta no próximo ciclo.
            continue;
          }

          if (generation.kind === "skip") {
            await db.insert(commentReplies).values({
              id: randomUUID(),
              socialAccountId: account.id,
              publicationId: pub.id,
              commentId: comment.id,
              commentText: comment.text.slice(0, 1000),
              commentUsername: comment.username,
              replyText: null,
              status: "skipped",
            });
            skipped++;
            continue;
          }

          try {
            await postCommentReply(comment.id, generation.text, token);
          } catch (err) {
            const code = getMetaErrorCode(err);
            if (code !== undefined && isRateLimitMetaError(code)) {
              logger.warn(
                "reply-comments: rate-limit ao responder — encerrando ciclo",
                { metaCode: code }
              );
              break outer;
            }
            failed++;
            logger.error("reply-comments: falha ao publicar resposta", {
              socialAccountId: account.id,
              commentId: comment.id,
              error: err instanceof Error ? err.message : String(err),
            });
            continue;
          }

          await db.insert(commentReplies).values({
            id: randomUUID(),
            socialAccountId: account.id,
            publicationId: pub.id,
            commentId: comment.id,
            commentText: comment.text.slice(0, 1000),
            commentUsername: comment.username,
            replyText: generation.text,
            status: "replied",
          });
          replied++;
          repliesThisRun++;
          logger.info("reply-comments: respondido", {
            socialAccountId: account.id,
            publicationId: pub.id,
            commentId: comment.id,
          });
        }
      }
    } catch (error) {
      failed++;
      logger.error("reply-comments: falha ao processar conta", {
        socialAccountId: account.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const result = { replied, skipped, failed, permissionDenied, canned, prefiltered };
  logger.info("reply-comments: concluído", result);
  return result;
}

/**
 * M-224 — task NORMAL (não agendada): disparo manual/API do mesmo ciclo. O
 * relógio é o comment-dm (ver trigger/comment-dm.ts).
 */
export const replyCommentsTask = task({
  id: "reply-comments",
  run: async () => runReplyComments(),
});
