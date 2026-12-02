// trigger/ingest-external-candidates.ts
//
// M-238 — PONTE AGENT-REACH → RADAR (task NORMAL, não schedule: o plano free
// tem 10 schedules e 9 estão usados; quem dispara é o script local
// scripts/agent-reach-bridge.mjs, no PC do dono, via tasks.trigger).
//
// POR QUE EXISTE: a fonte X do radar só lê 14 perfis fixos (M-168). O
// Agent-Reach, instalado no PC do dono com conta SECUNDÁRIA do X, busca no X
// inteiro. O PC NÃO recebe acesso ao banco: manda só URLs de status, e esta
// task faz o resto pelo MESMO caminho da varredura (discover-viral-clips):
//   re-resolução no fxtwitter (vídeo/métricas/pisos/janela da watchlist) →
//   heurística M-200 (idioma/mercado) → agrupamento por assunto M-185 →
//   dedup por source_url contra o histórico → juiz+frase em lote (fail-closed
//   para descoberta aberta) → insert 'new' → cap de 30 'new' vivos.
// As travas de identidade M-197/M-202 e a afinidade de nicho M-203 atuam no
// ranking do piloto automático sobre as linhas de viral_candidates — valem
// para estes candidatos sem nada a mais aqui.
//
// FONTE DISTINGUÍVEL SEM SCHEMA NOVO: o candidato entra como
// source_platform='x' (o resto do pipeline — montagem do tweet-reel, piloto —
// só sabe montar 'x'), e a origem fica em radar_runs.trigger
// ('agent-reach-x' | 'agent-reach-reddit'), coluna de texto livre já
// existente. Não há coluna livre por candidato que não tenha semântica
// (judge_note tira o candidato da lane automática; fail_reason é de descarte).
//
// Kill-switch: AGENT_REACH_INGEST_ENABLED=0 desliga (default ligado — a ponte
// só dispara quando o dono roda o script com --send).
//
// Fase 14 (1d) — A PONTE ACOMPANHA A VARREDURA, MAS SÓ PARA O DONO. A task
// aceita `payload.userId`, então não é "só do dono": o que a Fase 14 trouxe
// para a descoberta entra aqui atrás da guarda da conta, e para qualquer
// outra conta a task faz exatamente o que fazia.
//   • isOwnerAccount(userId): os sinais da leitura, a classe e a nota do juiz
//     são gravados na tabela de apoio (radar-signals.ts) logo depois do
//     INSERT. A ponte relê o post por id, então não há conta lida a gravar.
//   • xTrendsOnlyFor(userId) — o regime do dono: o lote vai ao juiz da
//     DESCOBERTA (números, classe, nota, critério (d) com prova visual) e o
//     reprovado é gravado como dispensado, com o motivo (flag
//     RADAR_PERSIST_REJECTED), como na varredura. Sem isso a ponte deixaria
//     entrar na fila do dono o anúncio que a varredura barra, e o mesmo post
//     reprovado voltaria ao juiz a cada disparo do script.
import { task, logger } from "@trigger.dev/sdk";
import { and, eq, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { viralCandidates, radarRuns } from "../src/db/schema.js";
import { envFlag } from "../src/config/env.js";
import {
  judgeAndPhraseBatch,
  type JudgeVerdict,
} from "../src/intelligence/radar-phrase.js";
import {
  passesHeuristicQuality,
  dedupeCandidates,
  overCapIds,
  judgeDownDefaultRelevant,
  judgeRejectedFailReason,
  NEW_CANDIDATES_CAP,
  EXPIRED_FAIL_REASON,
} from "../src/intelligence/viral-radar.js";
import { groupByTopic } from "../src/intelligence/topic-overlap.js";
import {
  ExternalCandidatesPayloadSchema,
  resolveExternalXCandidates,
} from "../src/intelligence/external-candidates.js";
import {
  isOwnerAccount,
  xTrendsOnlyFor,
} from "../src/orchestration/x-trends-only.js";
// Fase 14 (1d) — os sinais do candidato. Cada uso fica DENTRO de um
// `if (isOwnerAccount(…))` ou `if (xTrendsOnlyFor(…))` (contrato de escopo em
// src/intelligence/__tests__/radar-signals.test.ts).
import {
  saveSignals,
  signalsFromCandidate,
} from "../src/intelligence/radar-signals.js";

/** Mesmo teto de custo por run da varredura (juiz em lote). */
const MAX_NEW_PER_RUN = 20;

/**
 * O veredito do juiz como a ponte o usa (ver o mesmo tipo na varredura): a
 * nota, a classe, a pontuação e a marca `judged` faltam quando o juiz caiu.
 */
type Veredito = Pick<JudgeVerdict, "relevant" | "phrase"> &
  Partial<Omit<JudgeVerdict, "relevant" | "phrase">>;

export const ingestExternalCandidatesTask = task({
  id: "ingest-external-candidates",
  maxDuration: 300,
  run: async (raw: unknown) => {
    const inicio = Date.now();
    if (!envFlag("AGENT_REACH_INGEST_ENABLED", true)) {
      logger.info(
        "[radar] M-238: AGENT_REACH_INGEST_ENABLED desligada — ingestão externa ignorada"
      );
      return { enabled: false, inserted: 0 };
    }

    // Payload inválido NÃO lança (lançar = retry inútil do mesmo payload).
    const parsed = ExternalCandidatesPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      logger.error("[radar] M-238: payload inválido — nada ingerido", {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
      return { enabled: true, invalid: true, inserted: 0 };
    }
    const payload = parsed.data;
    const userId = payload.userId ?? process.env.VIRAL_RADAR_USER_ID?.trim();
    if (!userId) {
      logger.info(
        "[radar] M-238: sem userId no payload e sem VIRAL_RADAR_USER_ID — no-op"
      );
      return { enabled: false, inserted: 0 };
    }

    // ── 1. Re-resolução no fxtwitter (vídeo + métricas + pisos da watchlist) ──
    const { candidates: found, stats } = await resolveExternalXCandidates(
      payload.items
    );
    logger.info("[radar] M-238: itens externos resolvidos", {
      source: payload.source,
      ...stats,
    });

    // ── 2. Mesmos filtros da varredura (M-200, M-185, dedup por URL) ──
    const heuristicPass = found.filter(passesHeuristicQuality);
    const rejectedHeuristic = found.length - heuristicPass.length;
    const { winners, dismissed: dismissedByTopic } = groupByTopic(heuristicPass);

    const existingRows = await db
      .select({ sourceUrl: viralCandidates.sourceUrl })
      .from(viralCandidates)
      .where(eq(viralCandidates.userId, userId));
    const knownUrls = new Set(existingRows.map((r) => r.sourceUrl));
    let fresh = dedupeCandidates(winners, knownUrls);
    const dedupedByUrl = winners.length - fresh.length;
    if (fresh.length > MAX_NEW_PER_RUN) fresh = fresh.slice(0, MAX_NEW_PER_RUN);

    // ── 3. Juiz + frase em lote; juiz caído → descoberta aberta segurada ──
    // Fase 14 (1d) — no regime do dono, o juiz da DESCOBERTA (o mesmo da
    // varredura). Para qualquer outra conta a opção vai desligada: o juiz de
    // antes, com o prompt e a temperatura de antes.
    let verdicts: Veredito[] = fresh.map(() => ({ relevant: true, phrase: null }));
    if (fresh.length > 0) {
      try {
        verdicts = await judgeAndPhraseBatch(fresh, {
          descobertaDoDono: xTrendsOnlyFor(userId),
        });
      } catch (err) {
        logger.warn(
          "[radar] M-238: juiz/frases falhou — descoberta aberta segurada neste run",
          { error: err instanceof Error ? err.message : String(err) }
        );
        verdicts = fresh.map((c) => ({
          relevant: judgeDownDefaultRelevant(c),
          phrase: null,
        }));
      }
    }
    const julgados = fresh.map((c, i) => ({ c, v: verdicts[i] }));
    const judged = julgados.filter((x) => x.v?.relevant);
    const rejectedByJudge = fresh.length - judged.length;

    // ── 4. INSERT como 'new' (mesma forma das outras fontes) ──
    let inserted = 0;
    for (const { c, v } of judged) {
      try {
        const insercao = db
          .insert(viralCandidates)
          .values({
            userId,
            sourcePlatform: c.sourcePlatform,
            sourceUrl: c.sourceUrl,
            videoUrl: c.videoUrl,
            audioUrl: c.audioUrl,
            title: c.title,
            author: c.author,
            score: c.score,
            thumbnailUrl: c.thumbnailUrl,
            suggestedPhrase: v.phrase ?? null,
            status: "new",
          })
          .onConflictDoNothing();
        // Fase 14 (1d) — para o DONO o INSERT devolve o id da linha que entrou
        // e os sinais dela são gravados em seguida: os números da releitura,
        // a classe e a nota do juiz (é com a nota que o piloto automático
        // ordena a fila). Nunca lança — sem a tabela de apoio, ou com a flag
        // dos sinais desligada, o candidato entra do mesmo jeito. No conflito
        // não volta linha: o candidato já existia e nada é regravado. Para
        // outra conta, a consulta é a de antes, sem tirar nem pôr.
        if (isOwnerAccount(userId)) {
          const [linha] = await insercao.returning({ id: viralCandidates.id });
          if (linha) {
            await saveSignals(linha.id, {
              ...signalsFromCandidate(c),
              judgeClass: v.judgeClass,
              judgeScore: v.judgeScore,
            });
          }
        } else {
          await insercao;
        }
        inserted++;
      } catch (err) {
        logger.warn("[radar] M-238: insert de candidato falhou", {
          sourceUrl: c.sourceUrl,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 4b. Fase 14 (1d) — o reprovado pelo juiz fica gravado, como na varredura ──
    // Só no regime do dono e só o que o juiz JULGOU (`judged`): juiz caído ou
    // item sem veredito não grava nada e volta no próximo disparo. Entra como
    // 'dismissed', com o motivo e sem frase — não é material: o teto de 'new'
    // vivos, o piloto automático e o painel não o enxergam. O mesmo
    // onConflictDoNothing: linha que já existe não é regravada.
    let rejectedPersisted = 0;
    if (xTrendsOnlyFor(userId) && envFlag("RADAR_PERSIST_REJECTED", true)) {
      for (const { c, v } of julgados) {
        if (!v || v.relevant || v.judged !== true) continue;
        try {
          const [linha] = await db
            .insert(viralCandidates)
            .values({
              userId,
              sourcePlatform: c.sourcePlatform,
              sourceUrl: c.sourceUrl,
              videoUrl: c.videoUrl,
              audioUrl: c.audioUrl,
              title: c.title,
              author: c.author,
              score: c.score,
              thumbnailUrl: c.thumbnailUrl,
              status: "dismissed",
              failReason: judgeRejectedFailReason(v.note, v.judgeClass),
            })
            .onConflictDoNothing()
            .returning({ id: viralCandidates.id });
          if (linha) {
            rejectedPersisted++;
            await saveSignals(linha.id, {
              ...signalsFromCandidate(c),
              judgeClass: v.judgeClass,
              judgeScore: v.judgeScore,
            });
          }
        } catch (err) {
          logger.warn("[radar] M-238: gravação do reprovado pelo juiz falhou", {
            sourceUrl: c.sourceUrl,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // ── 5. CAP de 'new' vivos (idêntico à varredura) ──
    let expired = 0;
    try {
      const liveNew = await db
        .select({ id: viralCandidates.id })
        .from(viralCandidates)
        .where(
          and(
            eq(viralCandidates.userId, userId),
            eq(viralCandidates.status, "new")
          )
        )
        .orderBy(desc(viralCandidates.discoveredAt));
      for (const id of overCapIds(
        liveNew.map((r) => r.id),
        NEW_CANDIDATES_CAP
      )) {
        await db
          .update(viralCandidates)
          .set({ status: "dismissed", failReason: EXPIRED_FAIL_REASON })
          .where(eq(viralCandidates.id, id));
        expired++;
      }
    } catch (err) {
      logger.warn("[radar] M-238: aplicação do cap falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── 6. Telemetria: a origem externa fica em radar_runs.trigger ──
    try {
      await db.insert(radarRuns).values({
        userId,
        trigger: payload.source,
        found: found.length,
        rejectedHeuristic,
        deduped: dedupedByUrl + dismissedByTopic.length,
        rejectedJudge: rejectedByJudge,
        inserted,
        expired,
        durationMs: Date.now() - inicio,
      });
    } catch (err) {
      logger.warn("[radar] M-238: telemetria radar_runs falhou (segue)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const result = {
      enabled: true,
      source: payload.source,
      ...stats,
      rejectedHeuristic,
      dedupedByTopic: dismissedByTopic.length,
      dedupedByUrl,
      rejectedByJudge,
      // Fase 14 (1d) — reprovados pelo juiz gravados como dispensados (só dono).
      rejectedPersisted,
      inserted,
      expired,
    };
    logger.info("[radar] M-238: ingestão externa concluída", result);
    return result;
  },
});
