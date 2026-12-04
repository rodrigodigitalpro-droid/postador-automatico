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
  ensaioSocialSelling,
} from "../src/db/schema.js";
// P-0008/T-05 (passo 4) — respostas pelos modelos da marca, por conta.
import { lerSocialSelling, ensaioLigado } from "../src/engagement/social-selling-config.js";
import { planejarResposta, semAviso } from "../src/engagement/brand-reply-plan.js";
import { registraAlerta } from "../src/notifications/alert-log.js";
// P-0008/T-05 (passo 5) — RB73 b: reclamação de DM conta para a RB91.
import { desligarComentarioDm } from "../src/engagement/dm-desligar.js";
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
  /** P-0008/T-05 — comentários que o ensaio montou e gravou sem publicar */
  ensaiados: number;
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
  // P-0008/T-05 — comentários que o ensaio montou (sem publicar).
  let ensaiados = 0;
  // M-224 — resposta pronta (sem LLM) para emoji/elogio curto. Default OFF.
  const cannedEnabled = envFlag("COMMENT_REPLY_CANNED", false);
  // M-224 — pré-filtro por comments_count. Default ON; "off" volta ao antigo.
  const prefilterEnabled = envFlag("COMMENTS_COUNT_PREFILTER", true);
  const passouDoPrazo = () =>
    opts?.deadline !== undefined && Date.now() > opts.deadline;

  outer: for (const account of accounts) {
    let repliesThisRun = 0;
    // P-0008/T-05 (passo 4) — conta com o bloco social_selling responde pelos
    // modelos da marca (RB72 a RB81); sem o bloco, tudo como hoje.
    const ss = lerSocialSelling(account.socialSelling);
    if (ss && !ss.respostas.ligado) continue; // respostas desligadas na conta
    const pelosModelos = ss !== null && ss.respostas.motor === "modelos";
    const emEnsaio = pelosModelos && ensaioLigado();
    const maxRespostas = ss ? ss.respostas.maxPorExecucao : MAX_REPLIES_PER_RUN;
    try {
      const token = decryptToken(account.accessToken);
      const strategy = await loadActiveStrategy(account.userId);
      const niche = account.nicho ?? "conteúdo digital";

      const pubs = await db
        .select({
          id: publications.id,
          caption: publications.caption,
          platformMediaId: publications.platformMediaId,
          // P-0008/T-05 — os campos do post que as respostas usam (RB76, RB80).
          permalink: publications.permalink,
          ferramenta: publications.ferramenta,
          custo: publications.custo,
          sourceUrl: publications.sourceUrl,
          capturaEm: publications.capturaEm,
          commercial: publications.commercial,
          ctaTipo: publications.ctaTipo,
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
        if (repliesThisRun >= maxRespostas) break;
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

        // P-0008/T-05 (passo 4) — pelos modelos: ensaio ou de verdade.
        if (pelosModelos && ss) {
          const r = await responderPelosModelos({
            account,
            pub,
            comentarios: candidates.filter((c) => !processedSet.has(c.id)),
            ss,
            emEnsaio,
            token,
            vagas: maxRespostas - repliesThisRun,
          });
          repliesThisRun += r.respondidos;
          replied += emEnsaio ? 0 : r.respondidos;
          skipped += r.semResposta;
          failed += r.falhas;
          ensaiados += r.ensaiados;
          // RB91 — 1 reclamação de "não chegou" desliga o comentário→DM.
          if (r.reclamacoes >= Math.max(1, ss.commentDm.desligaSe.reclamacoes)) {
            await desligarComentarioDm({
              accountId: account.id,
              userId: account.userId,
              motivo: `${r.reclamacoes} reclamação(ões) de DM que não chegou nos comentários`,
            });
          }
          if (r.rateLimited) break outer;
          continue;
        }

        for (const comment of candidates) {
          if (repliesThisRun >= maxRespostas) break;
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

  const result = { replied, skipped, failed, permissionDenied, canned, prefiltered, ensaiados };
  logger.info("reply-comments: concluído", result);
  return result;
}

/**
 * P-0008/T-05 (passo 4) — responde os comentários de UM post pelos modelos da
 * marca (RB72 a RB81, RB103). Em ensaio (SOCIAL_SELLING_ENSAIO, default
 * ligado), monta, confere e grava em ensaio_social_selling, sem publicar e
 * sem tocar em comment_replies. Fora do ensaio, publica o `replied` e grava
 * todo destino em comment_replies (status, intencao, motor_usado...).
 */
async function responderPelosModelos(input: {
  account: { id: string; userId: string };
  pub: {
    id: string;
    permalink: string | null;
    ferramenta: string | null;
    custo: string | null;
    sourceUrl: string | null;
    capturaEm: Date | null;
    commercial: string;
    ctaTipo: string | null;
  };
  comentarios: Array<{ id: string; text: string; username: string | null }>;
  ss: NonNullable<ReturnType<typeof lerSocialSelling>>;
  emEnsaio: boolean;
  token: string;
  vagas: number;
}): Promise<{
  respondidos: number;
  semResposta: number;
  falhas: number;
  ensaiados: number;
  rateLimited: boolean;
  reclamacoes: number;
}> {
  const { account, pub, ss, emEnsaio } = input;
  const out = { respondidos: 0, semResposta: 0, falhas: 0, ensaiados: 0, rateLimited: false, reclamacoes: 0 };
  if (input.comentarios.length === 0 || input.vagas <= 0) return out;
  const aviso = ss.respostas.avisoIa;
  const n = ss.respostas.semRepetirUltimas;

  // RB78 — as últimas N respostas da conta e as do mesmo post (sem o aviso).
  const daConta = await db
    .select({ t: commentReplies.replyText })
    .from(commentReplies)
    .where(and(eq(commentReplies.socialAccountId, account.id), isNotNull(commentReplies.replyText)))
    .orderBy(desc(commentReplies.createdAt))
    .limit(n);
  const doPost = await db
    .select({ t: commentReplies.replyText })
    .from(commentReplies)
    .where(and(eq(commentReplies.publicationId, pub.id), isNotNull(commentReplies.replyText)));
  const recentes: string[] = [...daConta, ...doPost].map((r) => semAviso(r.t, aviso));
  let jaEnsaiados = new Set<string>();
  if (emEnsaio) {
    const doEnsaio = await db
      .select({ t: ensaioSocialSelling.texto })
      .from(ensaioSocialSelling)
      .where(
        and(
          eq(ensaioSocialSelling.socialAccountId, account.id),
          eq(ensaioSocialSelling.tipo, "resposta"),
          isNotNull(ensaioSocialSelling.texto)
        )
      )
      .orderBy(desc(ensaioSocialSelling.criadoEm))
      .limit(n);
    recentes.push(...doEnsaio.map((r) => semAviso(r.t, aviso)));
    // O ensaio não repete o mesmo comentário a cada ciclo.
    const vistos = await db
      .select({ c: ensaioSocialSelling.commentId })
      .from(ensaioSocialSelling)
      .where(
        and(
          eq(ensaioSocialSelling.tipo, "resposta"),
          inArray(ensaioSocialSelling.commentId, input.comentarios.map((c) => c.id))
        )
      );
    jaEnsaiados = new Set(vistos.map((v) => v.c));
  }

  for (const comment of input.comentarios) {
    if (out.respondidos >= input.vagas) break;
    if (jaEnsaiados.has(comment.id)) continue;
    const plano = planejarResposta({
      texto: comment.text,
      post: pub,
      recentes,
      aviso,
      donoNome: ss.respostas.donoNome,
    });
    if (plano.contaReclamacao) out.reclamacoes++;

    if (emEnsaio) {
      await db.insert(ensaioSocialSelling).values({
        id: randomUUID(),
        socialAccountId: account.id,
        publicationId: pub.id,
        commentId: comment.id,
        tipo: "resposta",
        texto: plano.texto,
        templateId: plano.templateId,
        intencao: plano.intencao,
        conferencia: [plano.status, plano.conferencia, plano.area ? `area:${plano.area}` : null]
          .filter(Boolean)
          .join(" | "),
      });
      out.ensaiados++;
      if (plano.status === "replied" && plano.texto) {
        recentes.push(semAviso(plano.texto, aviso));
        out.respondidos++;
      }
      continue;
    }

    const linha = {
      id: randomUUID(),
      socialAccountId: account.id,
      publicationId: pub.id,
      commentId: comment.id,
      commentText: comment.text.slice(0, 1000),
      commentUsername: comment.username,
      intencao: plano.intencao,
      motorUsado: "modelos",
      templateId: plano.templateId,
      conferencia: plano.conferencia,
      area: plano.area,
    };

    if (plano.status !== "replied" || !plano.texto) {
      await db
        .insert(commentReplies)
        .values({ ...linha, replyText: null, status: plano.status })
        .onConflictDoNothing();
      out.semResposta++;
      // RB73 d — publi ou parceria: a única intenção que sobe ao dono. O card
      // "Alertas" do painel mostra só o assunto: o link e o trecho vão nele.
      if (plano.status === "ao_dono") {
        await registraAlerta({
          source: "social-selling",
          severity: "info",
          userId: account.userId,
          subject: `Proposta de publi ou parceria em ${pub.permalink ?? "um post"}: "${comment.text.slice(0, 80)}"`,
          html: `<p>Comentário de @${comment.username ?? "?"} pedindo publi ou parceria. O robô não respondeu: é decisão sua.</p><p>Post: ${pub.permalink ?? "(sem link)"}</p>`,
        });
      }
      continue;
    }

    let replyId: string;
    try {
      replyId = await postCommentReply(comment.id, plano.texto, input.token);
    } catch (err) {
      const code = getMetaErrorCode(err);
      if (code !== undefined && isRateLimitMetaError(code)) {
        out.rateLimited = true;
        return out;
      }
      out.falhas++;
      logger.error("reply-comments: falha ao publicar resposta pelo modelo", {
        socialAccountId: account.id,
        commentId: comment.id,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    await db
      .insert(commentReplies)
      .values({ ...linha, replyText: plano.texto, status: "replied", replyCommentId: replyId })
      .onConflictDoNothing();
    recentes.push(semAviso(plano.texto, aviso));
    out.respondidos++;
  }
  return out;
}

/**
 * M-224 — task NORMAL (não agendada): disparo manual/API do mesmo ciclo. O
 * relógio é o comment-dm (ver trigger/comment-dm.ts).
 */
export const replyCommentsTask = task({
  id: "reply-comments",
  run: async () => runReplyComments(),
});
