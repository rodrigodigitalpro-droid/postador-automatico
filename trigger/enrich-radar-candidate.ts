// trigger/enrich-radar-candidate.ts
//
// M-129 — ENRIQUECE o candidato colado à mão no radar: gera a frase de
// recontextualização na hora do paste, em vez de deixar o campo vazio pro
// fundador escrever. O texto do tweet É a notícia (o resolvedor fxtwitter já o
// guardou como title do candidato) — o MESMO juiz+fraseador da varredura
// (judgeAndPhraseBatch) julga e frase; o AutoRefresh do painel /radar traz a
// frase quando pronta.
//
// Disparada pela server action addManualCandidate (web/app/(dashboard)/radar/
// actions.ts) em BEST-EFFORT: falha do disparo nunca falha o paste.
//
// REGRAS (ver src/intelligence/radar-enrich.ts):
//   • só enriquece candidato 'new' com frase vazia (shouldEnrichCandidate);
//   • juiz reprovou relevância → NÃO descarta (o fundador colou de propósito;
//     loga e deixa sem frase — o humano escreve no card, fluxo de hoje);
//   • o UPDATE reconfere status='new' no WHERE (não sobrescrever candidato que
//     entrou em montagem entre o SELECT e o UPDATE);
//   • FALHA GRACIOSA: quota/JSON/sem chave → loga e sai; o campo fica vazio.
import { task, logger } from "@trigger.dev/sdk";
import { and, eq, isNull, or } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { viralCandidates } from "../src/db/schema.js";
import { judgeAndPhraseBatch } from "../src/intelligence/radar-phrase.js";
import {
  shouldEnrichCandidate,
  enrichOutcomeFromVerdict,
} from "../src/intelligence/radar-enrich.js";

export const enrichRadarCandidate = task({
  id: "enrich-radar-candidate",
  // Curto de propósito: 1 SELECT + 1 chamada Gemini + 1 UPDATE. 180s cobre o
  // pior caso do withModelFallback (45s + 75s de backoff de quota) com folga —
  // bem abaixo dos 300s default (retries: default do trigger.config).
  maxDuration: 180,
  run: async (payload: { candidateId: string; userId: string }) => {
    const { candidateId, userId } = payload;

    // Ownership embutido no WHERE (mesmo padrão do assemble-tweet-reel).
    const [candidate] = await db
      .select({
        id: viralCandidates.id,
        status: viralCandidates.status,
        suggestedPhrase: viralCandidates.suggestedPhrase,
        sourcePlatform: viralCandidates.sourcePlatform,
        title: viralCandidates.title,
        author: viralCandidates.author,
      })
      .from(viralCandidates)
      .where(
        and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId))
      )
      .limit(1);

    if (!candidate) {
      logger.warn(
        `enrich-radar-candidate: candidato ${candidateId} não encontrado — abortando`
      );
      return { ok: false as const, enriched: false, reason: "candidato não encontrado" };
    }

    if (!shouldEnrichCandidate(candidate)) {
      // Já tem frase (varredura/humano) ou saiu de 'new' (montagem/descarte) —
      // nada a fazer, e NUNCA sobrescrever.
      logger.info(
        `enrich-radar-candidate: candidato ${candidateId} não precisa de frase ` +
          `(status=${candidate.status}, temFrase=${Boolean(
            candidate.suggestedPhrase?.trim()
          )}) — no-op`
      );
      return { ok: true as const, enriched: false, reason: "não precisa" };
    }

    let outcome;
    try {
      // MESMO juiz+prompt da varredura (lote de 1; withModelFallback por dentro).
      const [verdict] = await judgeAndPhraseBatch([
        {
          sourcePlatform: candidate.sourcePlatform,
          title: candidate.title,
          author: candidate.author,
        },
      ]);
      outcome = enrichOutcomeFromVerdict(verdict);
    } catch (err) {
      // FALHA GRACIOSA (quota/sem chave/JSON): o campo fica vazio — fluxo atual
      // do painel (o humano escreve a frase no card). Nunca relança.
      logger.warn(
        `enrich-radar-candidate: juiz falhou (campo segue vazio, fluxo manual): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return { ok: false as const, enriched: false, reason: "juiz indisponível" };
    }

    if (outcome.action === "skip") {
      // Juiz reprovou / frase inutilizável → NÃO descarta (o fundador colou de
      // propósito — curadoria humana já feita). M-159: em vez de silêncio, a
      // OPINIÃO do juiz vai pro card (judge_note) — o humano lê e decide.
      if (outcome.note || outcome.phrase) {
        // M-181 (mandato do fundador: "quero que ela faça a frase mesmo com o
        // alerta") — o card reprovado deixa de chegar MUDO: junto da opinião
        // vai a frase sugerida, pronta pra quem discordar montar em 1 clique.
        // O candidato continua 'new' e FORA de toda lane automática (a trava
        // do autopilot é a judgeNote) — sugerir não é aprovar.
        await db
          .update(viralCandidates)
          .set(
            outcome.phrase
              ? { judgeNote: outcome.note, suggestedPhrase: outcome.phrase }
              : { judgeNote: outcome.note }
          )
          .where(
            and(
              eq(viralCandidates.id, candidateId),
              eq(viralCandidates.userId, userId),
              eq(viralCandidates.status, "new"),
              // Guarda de corrida (red-team): se uma frase entrou entre o
              // SELECT e aqui (varredura/humano), a opinião negativa NÃO
              // aterrissa ao lado dela.
              or(
                isNull(viralCandidates.suggestedPhrase),
                eq(viralCandidates.suggestedPhrase, "")
              )
            )
          );
      }
      logger.info(
        `enrich-radar-candidate: candidato ${candidateId} sem frase (${outcome.reason}) — ` +
          `segue 'new' pra frase manual${outcome.note ? " (nota do juiz gravada no card)" : ""}`
      );
      return { ok: true as const, enriched: false, reason: outcome.reason };
    }

    // WHERE status='new' reconfere o estado (lock otimista): se o candidato
    // entrou em montagem entre o SELECT e aqui, NÃO sobrescreve nada.
    // M-159: frase entrando limpa nota antiga (não faz sentido opinião
    // negativa ao lado de frase aprovada).
    const updated = await db
      .update(viralCandidates)
      .set({ suggestedPhrase: outcome.phrase, judgeNote: null })
      .where(
        and(
          eq(viralCandidates.id, candidateId),
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.status, "new")
        )
      )
      .returning({ id: viralCandidates.id });

    const enriched = updated.length > 0;
    logger.info(
      `enrich-radar-candidate: candidato ${candidateId} ${
        enriched ? "frase preenchida" : "saiu de 'new' durante a geração — não gravou"
      }`
    );
    return { ok: true as const, enriched, reason: enriched ? "frase preenchida" : "estado mudou" };
  },
});
