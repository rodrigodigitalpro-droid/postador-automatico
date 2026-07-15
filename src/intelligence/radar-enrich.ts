// src/intelligence/radar-enrich.ts
//
// M-129 — DECISÃO do enriquecimento do candidato colado à mão no radar.
//
// PORQUÊ: quando o fundador cola um link do X, o resolvedor (fxtwitter) já
// captura o texto do tweet como title — o texto do tweet É a notícia. A task
// trigger/enrich-radar-candidate.ts usa estas funções PURAS pra decidir se
// gera a frase de recontextualização (mesmo juiz da varredura,
// judgeAndPhraseBatch) e o que fazer com o veredito.
//
// REGRA EDITORIAL (diferente do autopilot): o juiz reprovar a relevância NUNCA
// descarta o candidato — o fundador colou de propósito, a curadoria humana já
// aconteceu. Por construção, o outcome daqui só tem 'fill' ou 'skip' (não
// existe um 'dismiss' possível). O pior caso é o campo da frase seguir vazio,
// exatamente o fluxo de hoje (o humano escreve no card).
//
// Fica em src/intelligence (vizinho do radar-autopilot) pra ser testável sem o
// SDK do Trigger; a task em trigger/ é só o wrapper com I/O.
import { isUsablePhrase } from "./radar-autopilot.js";

/** Subconjunto do candidato que a decisão de enriquecer olha. */
export interface EnrichableCandidate {
  status: string;
  suggestedPhrase: string | null;
}

/**
 * PURA — o candidato deve ser enriquecido? SÓ status 'new' (aguardando
 * triagem — 'building'/'used'/'dismissed'/'failed' nunca: não sobrescrever
 * candidato em montagem/consumido) E frase vazia/ausente (se a varredura ou o
 * humano já preencheram, não há o que fazer).
 */
export function shouldEnrichCandidate(candidate: EnrichableCandidate): boolean {
  return (
    candidate.status === "new" &&
    (candidate.suggestedPhrase ?? "").trim().length === 0
  );
}

/**
 * O que fazer com o veredito do juiz. Por construção NÃO existe variante de
 * descarte: colado à mão = curadoria humana feita (ver cabeçalho).
 */
export type EnrichOutcome =
  | { action: "fill"; phrase: string }
  | {
      action: "skip";
      reason: "juiz-reprovou" | "frase-inutilizavel" | "sem-veredito";
    };

/**
 * PURA — converte o veredito de judgeAndPhraseBatch (lote de 1) no outcome:
 *   • relevante + frase utilizável (piso de 5 palavras, isUsablePhrase) → fill;
 *   • juiz reprovou → skip 'juiz-reprovou' (loga e deixa sem frase — NUNCA
 *     descarta; o fundador colou de propósito);
 *   • relevante mas frase curta/lixo de parse → skip 'frase-inutilizavel';
 *   • veredito ausente (array vazio/desalinhado) → skip 'sem-veredito'.
 */
export function enrichOutcomeFromVerdict(
  verdict: { relevant: boolean; phrase: string | null } | undefined
): EnrichOutcome {
  if (!verdict) return { action: "skip", reason: "sem-veredito" };
  if (!verdict.relevant) return { action: "skip", reason: "juiz-reprovou" };
  const phrase = verdict.phrase?.trim() ?? "";
  if (!isUsablePhrase(phrase)) {
    return { action: "skip", reason: "frase-inutilizavel" };
  }
  return { action: "fill", phrase };
}
