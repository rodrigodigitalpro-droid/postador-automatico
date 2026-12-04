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
import { randomUUID } from "node:crypto";
import { and, eq, gte, lt, isNotNull, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, dmReplies, ensaioSocialSelling } from "../src/db/schema.js";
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
// P-0008/T-05 (passo 5) — a trava, o desligar sozinho e a D7, por conta.
import {
  lerSocialSelling,
  ensaioLigado,
  type SocialSellingConfig,
} from "../src/engagement/social-selling-config.js";
import {
  motivoDesligarPorErro,
  motivoDesligarPeloLimiar,
  programaLiberado,
  confirmaEntrega,
} from "../src/engagement/dm-guard.js";
import { leituraDoAppVence, lerStatusDoApp, type StatusDoApp } from "../src/engagement/meta-app-status.js";
import {
  desligarComentarioDm,
  gravarRegistroCommentDm,
  tentativasDmDoDia,
} from "../src/engagement/dm-desligar.js";
import {
  RESPOSTA_PUBLICA_FALHA,
  RESPOSTA_PUBLICA_ENVIADA,
  comAviso,
  conferirTexto,
  escolherSemRepetir,
} from "../src/engagement/brand-reply-templates.js";
// P-0008/T-05 (passo 6) — a DM e a resposta pública da marca.
import { montarDm, linkRedirect, assuntoDoPost } from "../src/engagement/dm-invite.js";
import { semAviso } from "../src/engagement/brand-reply-plan.js";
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
 * P-0008/T-05 — as últimas respostas públicas do funil DM da conta (sem o
 * aviso), para o sorteio sem repetir (RB78). Em ensaio, também as do ensaio.
 */
async function respostasPublicasRecentes(
  accountId: string,
  aviso: string,
  n: number,
  emEnsaio: boolean
): Promise<string[]> {
  const pubs = await db
    .select({ id: publications.id })
    .from(publications)
    .where(eq(publications.socialAccountId, accountId));
  const ids = pubs.map((p) => p.id);
  const reais =
    ids.length === 0
      ? []
      : await db
          .select({ t: dmReplies.publicReplyText })
          .from(dmReplies)
          .where(and(inArray(dmReplies.publicationId, ids), isNotNull(dmReplies.publicReplyText)))
          .orderBy(desc(dmReplies.sentAt))
          .limit(n);
  const ensaio = emEnsaio
    ? await db
        .select({ t: ensaioSocialSelling.texto })
        .from(ensaioSocialSelling)
        .where(
          and(
            eq(ensaioSocialSelling.socialAccountId, accountId),
            eq(ensaioSocialSelling.tipo, "resposta_publica"),
            isNotNull(ensaioSocialSelling.texto)
          )
        )
        .orderBy(desc(ensaioSocialSelling.criadoEm))
        .limit(n)
    : [];
  return [...reais, ...ensaio].map((r) => semAviso(r.t, aviso));
}

/**
 * P-0008/T-05 — RB90 (chave desligada com convite publicado), RB93 (programa
 * de afiliado inativo) e D8 (falha de envio): o comentário NÃO recebe DM; sai
 * UMA resposta pública do modelo de falha da §11.3.5, que aponta para o link
 * da legenda. Idempotente pelo comment_id (a linha em dm_replies). Em ensaio,
 * monta, confere e grava em ensaio_social_selling, sem publicar.
 * `linhaJaExiste` = a D8: a linha 'failed' já foi gravada pela reserva.
 */
async function responderFalhaPublica(input: {
  ss: SocialSellingConfig;
  emEnsaio: boolean;
  accountId: string;
  pub: { id: string; userId: string };
  comment: { id: string; username: string | null };
  status: "chave_desligada" | "programa_inativo" | "failed";
  linhaJaExiste: boolean;
  recentes: string[];
  token: string;
}): Promise<"publicada" | "ensaio" | "pulada"> {
  const aviso = input.ss.respostas.avisoIa;
  const escolhido = escolherSemRepetir(RESPOSTA_PUBLICA_FALHA, input.recentes);
  // O modelo de falha fala da DM com a verdade ("não saiu"): é texto do motor.
  const falha = escolhido
    ? conferirTexto(escolhido.texto, "resposta_publica", { entregaReal: true })
    : "repeticao";
  const texto = escolhido && !falha ? comAviso(escolhido.texto, aviso) : null;

  if (input.emEnsaio) {
    const ja = await db
      .select({ id: ensaioSocialSelling.id })
      .from(ensaioSocialSelling)
      .where(and(eq(ensaioSocialSelling.commentId, input.comment.id), eq(ensaioSocialSelling.tipo, "resposta_publica")))
      .limit(1);
    if (ja.length > 0) return "pulada";
    await db.insert(ensaioSocialSelling).values({
      id: randomUUID(),
      socialAccountId: input.accountId,
      publicationId: input.pub.id,
      commentId: input.comment.id,
      tipo: "resposta_publica",
      texto,
      templateId: escolhido?.id ?? null,
      intencao: input.status,
      conferencia: falha,
    });
    if (escolhido && texto) input.recentes.push(escolhido.texto);
    return "ensaio";
  }

  let linhaId: string | null = null;
  if (input.linhaJaExiste) {
    const [l] = await db
      .select({ id: dmReplies.id, pr: dmReplies.publicReplyStatus })
      .from(dmReplies)
      .where(eq(dmReplies.commentId, input.comment.id))
      .limit(1);
    if (!l || l.pr) return "pulada"; // a resposta de falha sai UMA vez
    linhaId = l.id;
  } else {
    const rows = await db
      .insert(dmReplies)
      .values({
        commentId: input.comment.id,
        publicationId: input.pub.id,
        userId: input.pub.userId,
        commentUsername: input.comment.username,
        status: input.status,
      })
      .onConflictDoNothing({ target: dmReplies.commentId })
      .returning({ id: dmReplies.id });
    if (rows.length === 0) return "pulada";
    linhaId = rows[0].id;
  }

  if (!input.ss.commentDm.respostaPublica || !escolhido || !texto) {
    await db
      .update(dmReplies)
      .set({ publicReplyStatus: "calada", conferencia: falha ?? "resposta_publica_desligada" })
      .where(eq(dmReplies.id, linhaId));
    return "pulada";
  }
  try {
    const replyId = await postCommentReply(input.comment.id, texto, input.token);
    await db
      .update(dmReplies)
      .set({ publicReplyText: texto, publicReplyId: replyId, publicReplyStatus: "enviada", templateId: escolhido.id })
      .where(eq(dmReplies.id, linhaId));
    input.recentes.push(escolhido.texto);
    return "publicada";
  } catch (err) {
    // Se essa resposta falhar, nada se repete (o comentário já tem linha).
    await db
      .update(dmReplies)
      .set({ publicReplyStatus: "falhou", conferencia: (err instanceof Error ? err.message : String(err)).slice(0, 200) })
      .where(eq(dmReplies.id, linhaId));
    return "pulada";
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
    // P-0008/T-05 (passo 5) — a leitura diária do app (uma por execução, no
    // ciclo :00) e as chaves desligadas pelo robô neste ciclo.
    let statusDoApp: StatusDoApp | null = null;
    let desligadas = 0;
    let semDm = 0;
    const emEnsaio = ensaioLigado();

    outer: for (const account of accounts) {
      let dmsThisRun = 0;
      // P-0008/T-05 — o bloco social_selling da conta (null = como hoje).
      const ss = lerSocialSelling(account.socialSelling);
      try {
        // RB83 (1) — leitura diária do status do app, sem relógio novo: no
        // ciclo :00, quando papeis_lidos_em tem mais de 24 h.
        if (ss && coldSweep && leituraDoAppVence(ss.commentDm.papeisLidosEm, new Date())) {
          statusDoApp ??= await lerStatusDoApp();
          const agoraIso = new Date().toISOString();
          await gravarRegistroCommentDm(account.id, {
            papeis_lidos_em: agoraIso,
            papeis_n: statusDoApp.papeis,
            permissao_status: statusDoApp.permissao,
            ...(statusDoApp.permissao === "live" && !ss.commentDm.appReviewAprovadaEm
              ? { app_review_aprovada_em: agoraIso }
              : {}),
          });
        }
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
            // P-0008/T-05 — RB83 e RB93.
            dmConfirmacao: publications.dmConfirmacao,
            commercial: publications.commercial,
            affiliateProgram: publications.affiliateProgram,
            // P-0008/T-05 (passo 6) — os campos da DM da marca (RB87).
            shortCode: publications.shortCode,
            caption: publications.caption,
            dmMaterial: publications.dmMaterial,
            custo: publications.custo,
            sourceUrl: publications.sourceUrl,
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

          // P-0008/T-05 — RB90 (chave desligada) e RB93 (programa inativo):
          // nenhuma DM nova; quem comentou a palavra recebe o modelo de falha.
          if (ss && (!account.commentDmEnabled || !programaLiberado(ss, pub))) {
            const recentes = await respostasPublicasRecentes(
              account.id,
              ss.respostas.avisoIa,
              ss.respostas.semRepetirUltimas,
              emEnsaio
            );
            for (const comment of pendentes) {
              const r = await responderFalhaPublica({
                ss,
                emEnsaio,
                accountId: account.id,
                pub,
                comment: { id: comment.id, username: comment.username ?? null },
                status: !account.commentDmEnabled ? "chave_desligada" : "programa_inativo",
                linhaJaExiste: false,
                recentes,
                token,
              });
              if (r !== "pulada") semDm++;
            }
            continue;
          }

          // P-0008/T-05 (passo 6) — RB87 com o bloco social_selling: só
          // comentário de até 7 dias (janela_dm_dias), 1 DM por pessoa por
          // post (pelo username; o IGSID só volta depois do envio), a DM pelos
          // modelos da §11.3.4 com o link /r/ e a resposta pública da §11.3.5.
          let paraEnviar = pendentes;
          let dmDaMarca: ReturnType<typeof montarDm> | null = null;
          let recentesPublicas: string[] = [];
          if (ss) {
            const corte = Date.now() - ss.commentDm.janelaDmDias * 24 * 60 * 60 * 1000;
            const jaAtendidos = await db
              .select({ u: dmReplies.commentUsername })
              .from(dmReplies)
              .where(and(eq(dmReplies.publicationId, pub.id), isNotNull(dmReplies.commentUsername)));
            const pessoas = new Set(jaAtendidos.map((r) => (r.u ?? "").toLowerCase()));
            paraEnviar = pendentes.filter((c) => {
              const ts = c.timestamp ? Date.parse(c.timestamp) : NaN;
              if (!Number.isFinite(ts) || ts < corte) return false;
              const quem = (c.username ?? "").toLowerCase();
              if (quem && pessoas.has(quem)) return false;
              if (quem) pessoas.add(quem);
              return true;
            });
            const link = linkRedirect(process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL, pub.shortCode) ?? pub.trackedUrl;
            dmDaMarca = montarDm({
              perfil: account.platformUsername ?? "",
              palavra: pub.dmKeyword,
              assunto: assuntoDoPost(pub.caption),
              material: pub.dmMaterial,
              link,
              custo: pub.custo,
              sourceUrl: pub.sourceUrl,
              afiliado: pub.commercial === "afiliado",
            });
            recentesPublicas = await respostasPublicasRecentes(
              account.id,
              ss.respostas.avisoIa,
              ss.respostas.semRepetirUltimas,
              emEnsaio
            );

            // Ensaio: monta a DM e a resposta pública, confere e grava em
            // ensaio_social_selling. Nunca chama a Meta, nunca dm_replies.
            if (emEnsaio) {
              const vistos = await db
                .select({ c: ensaioSocialSelling.commentId })
                .from(ensaioSocialSelling)
                .where(
                  and(
                    eq(ensaioSocialSelling.tipo, "dm"),
                    inArray(ensaioSocialSelling.commentId, paraEnviar.map((c) => c.id).concat("-"))
                  )
                );
              const jaEnsaiados = new Set(vistos.map((v) => v.c));
              for (const comment of paraEnviar) {
                if (jaEnsaiados.has(comment.id)) continue;
                const pubOk = escolherSemRepetir(RESPOSTA_PUBLICA_ENVIADA, recentesPublicas);
                const falhaPub = pubOk
                  ? conferirTexto(pubOk.texto, "resposta_publica", { entregaReal: true })
                  : "repeticao";
                await db.insert(ensaioSocialSelling).values([
                  {
                    id: randomUUID(),
                    socialAccountId: account.id,
                    publicationId: pub.id,
                    commentId: comment.id,
                    tipo: "dm",
                    texto: dmDaMarca.texto,
                    templateId: dmDaMarca.templateId,
                    intencao: "convite",
                    conferencia: "conferencia" in dmDaMarca ? dmDaMarca.conferencia : null,
                  },
                  {
                    id: randomUUID(),
                    socialAccountId: account.id,
                    publicationId: pub.id,
                    commentId: comment.id,
                    tipo: "resposta_publica",
                    texto: pubOk && !falhaPub && dmDaMarca.texto ? comAviso(pubOk.texto, ss.respostas.avisoIa) : null,
                    templateId: pubOk?.id ?? null,
                    intencao: "convite",
                    conferencia: dmDaMarca.texto ? falhaPub : "sem DM, sem resposta pública",
                  },
                ]);
                if (pubOk && !falhaPub) recentesPublicas.push(pubOk.texto);
                semDm++;
              }
              continue;
            }

            // RB103 — a DM não passou na conferência: não envia e grava o motivo.
            if (!dmDaMarca.texto) {
              for (const comment of paraEnviar) {
                await db
                  .insert(dmReplies)
                  .values({
                    commentId: comment.id,
                    publicationId: pub.id,
                    userId: pub.userId,
                    commentUsername: comment.username ?? null,
                    status: "failed",
                    failReason: "a DM não passou na conferência (RB103); não enviada",
                    conferencia: "conferencia" in dmDaMarca ? dmDaMarca.conferencia : null,
                    templateId: dmDaMarca.templateId,
                  })
                  .onConflictDoNothing({ target: dmReplies.commentId });
              }
              continue;
            }
          }

          const dmMessage = dmDaMarca?.texto ?? buildDmMessage(pub.trackedUrl);

          for (const comment of paraEnviar) {
            if (dmsThisRun >= (ss ? ss.commentDm.maxPorExecucao : MAX_DMS_PER_RUN)) break;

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

            // P-0008/T-05 (passo 5, D7) — depois de gravar 'failed', a regra
            // de desligar sozinho (RB91 + decisão 26), no mesmo ciclo.
            if (ss && (r.tipo === "falhou" || r.tipo === "permissao")) {
              const motivo =
                motivoDesligarPorErro(r.metaCode, r.metaSubcode) ??
                motivoDesligarPeloLimiar(
                  await tentativasDmDoDia(account.id),
                  ss.commentDm.desligaSe.falhaPctDia
                );
              // D8 — na falha, UMA resposta pública do modelo de falha (o link
              // está na legenda); se ela falhar, nada se repete.
              await responderFalhaPublica({
                ss,
                emEnsaio: false,
                accountId: account.id,
                pub,
                comment: { id: comment.id, username: comment.username ?? null },
                status: "failed",
                linhaJaExiste: true,
                recentes: recentesPublicas,
                token,
              });
              if (motivo) {
                const desligou = await desligarComentarioDm({
                  accountId: account.id,
                  userId: account.userId,
                  motivo,
                });
                if (desligou) desligadas++;
                logger.warn("comment-dm: RB91 — comentário→DM desligado pelo robô", {
                  socialAccountId: account.id,
                  motivo,
                });
                continue outer; // sem DM nova nesta conta
              }
            }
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
              // o código e o subcódigo; o comentário não volta (D1). Com o
              // bloco, a D8 já respondeu em público acima.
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
            // P-0008/T-05 — RB83 (3): a 1ª DM com message_id a quem não tem
            // papel no app, num post de confirmação, confirma a entrega.
            if (
              ss &&
              r.gravado &&
              confirmaEntrega({
                cfg: ss,
                messageId: r.messageId,
                postDeConfirmacao: pub.dmConfirmacao,
                comentarista: comment.username ?? null,
                proprioPerfil: account.platformUsername,
              })
            ) {
              const agoraIso = new Date().toISOString();
              await gravarRegistroCommentDm(account.id, {
                entrega_confirmada_em: agoraIso,
                entrega_message_id: r.messageId,
              });
              ss.commentDm.entregaConfirmadaEm = agoraIso;
              ss.commentDm.entregaMessageId = r.messageId;
              logger.info("comment-dm: RB83 — entrega da DM confirmada", { socialAccountId: account.id });
            }
            logger.info("comment-dm: link enviado no direct", {
              socialAccountId: account.id,
              publicationId: pub.id,
              commentId: comment.id,
              gravado: r.gravado,
            });
            // A resposta pública só sai com o 'sent' gravado (RB88).
            if (!r.gravado) continue;

            // P-0008/T-05 (passo 6) — RB88 com o bloco: modelo da §11.3.5,
            // variado (RB78), com o aviso (RB75), sem emoji; modelos
            // esgotados → a resposta pública se cala e a DM já saiu.
            if (ss) {
              const [linha] = await db
                .select({ id: dmReplies.id })
                .from(dmReplies)
                .where(eq(dmReplies.commentId, comment.id))
                .limit(1);
              if (!linha) continue;
              await db
                .update(dmReplies)
                .set({ templateId: dmDaMarca?.templateId ?? null })
                .where(eq(dmReplies.id, linha.id));
              const escolhido = ss.commentDm.respostaPublica
                ? escolherSemRepetir(RESPOSTA_PUBLICA_ENVIADA, recentesPublicas)
                : null;
              const falhaPub = escolhido
                ? conferirTexto(escolhido.texto, "resposta_publica", { entregaReal: true })
                : "calada";
              if (!escolhido || falhaPub) {
                await db
                  .update(dmReplies)
                  .set({ publicReplyStatus: "calada", conferencia: falhaPub ?? "repeticao" })
                  .where(eq(dmReplies.id, linha.id));
                continue;
              }
              const texto = comAviso(escolhido.texto, ss.respostas.avisoIa);
              try {
                const replyId = await postCommentReply(comment.id, texto, token);
                await db
                  .update(dmReplies)
                  .set({ publicReplyText: texto, publicReplyId: replyId, publicReplyStatus: "enviada" })
                  .where(eq(dmReplies.id, linha.id));
                recentesPublicas.push(escolhido.texto);
                publicReplied++;
              } catch (err) {
                await db
                  .update(dmReplies)
                  .set({ publicReplyStatus: "falhou" })
                  .where(eq(dmReplies.id, linha.id));
                logger.warn("comment-dm: falha na resposta pública da marca (DM já enviada, segue)", {
                  commentId: comment.id,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
              continue;
            }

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
      // P-0008/T-05 — chaves desligadas pelo robô (RB91) e comentários da
      // palavra atendidos sem DM (RB90/RB93), reais ou em ensaio.
      desligadas,
      semDm,
      replies,
    };
    logger.info("comment-dm: concluído", result);
    return result;
  },
});
