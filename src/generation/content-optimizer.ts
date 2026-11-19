// src/generation/content-optimizer.ts
//
// CONTENT OPTIMIZER (M-42) — aplica o padrão "nota → crítica → reescrita"
// (plan-optimizer) à GERAÇÃO de conteúdo. Em vez de UM passe de refino fixo, o
// post é pontuado pelo editor-chefe (quality-gate), criticado e reescrito em
// rounds — mantendo SEMPRE a melhor versão — até a nota estabilizar (plateau)
// ou esgotar o teto de rounds. Resultado: cada post tende a uma qualidade
// mais alta sem intervenção humana.
//
// DESIGN testável: as funções de pontuar (score) e reescrever (refine) são
// INJETADAS, então todo o loop é coberto por testes sem tocar a rede.
//
// FILOSOFIA DE FALHA: NUNCA lança. Em qualquer indisponibilidade de pontuação
// cai para o melhor conteúdo conhecido (no pior caso, o rascunho original) —
// o refino jamais derruba a geração.
import type { GeneratedContent } from "../schemas/generated-content.js";
import type { QualityVerdict } from "./quality-gate.js";

export interface OptimizeConfig {
  /** Teto de rounds de reescrita (cap de custo/latência). */
  maxRounds: number;
  /** Margem mínima de nota para aceitar uma reescrita como nova melhor (anti-ruído). */
  margin: number;
  /** Rounds consecutivos sem ganho antes de parar (detecção de plateau). */
  patience: number;
  /**
   * M-221 — nota inicial a partir da qual o rascunho é devolvido SEM refino
   * (economiza ~2 chamadas por post quando o rascunho já passa). Ausente =
   * comportamento atual (sempre tenta refinar).
   */
  skipAtOrAbove?: number;
}

/** Lê um inteiro de env com fallback seguro (valor não-numérico → default). */
function envInt(key: string, fallback: number): number {
  const raw = Number(process.env[key] ?? String(fallback));
  return Number.isFinite(raw) ? raw : fallback;
}

/**
 * Defaults conservadores (custo/latência): até 3 reescritas, mas para logo no
 * primeiro round sem ganho real. Tudo sobrescrevível por env para experimentação;
 * valores inválidos caem no default em vez de desligar o loop silenciosamente.
 */
export const DEFAULT_OPTIMIZE_CONFIG: OptimizeConfig = {
  // M-48 — default 1 (era 3): no plano grátis do Trigger, 3 rounds deixavam a
  // geração lenta (~8 min). 1 round ainda passa pelo conselho/refino uma vez.
  // Subir via env CONTENT_OPTIMIZE_ROUNDS=2/3 quando a qualidade for prioridade > velocidade.
  maxRounds: envInt("CONTENT_OPTIMIZE_ROUNDS", 1),
  margin: envInt("CONTENT_OPTIMIZE_MARGIN", 2),
  patience: envInt("CONTENT_OPTIMIZE_PATIENCE", 1),
};

export interface OptimizeResult {
  /** A melhor versão encontrada (o deliverable). */
  content: GeneratedContent;
  /** Nota final (0-100) da melhor versão; null quando a pontuação ficou indisponível. */
  score: number | null;
  /** Notas/crítica da melhor versão (M-65 #5: reaproveitadas pelo gate do enqueue
   *  para NÃO re-avaliar o mesmo post). null quando a pontuação ficou indisponível. */
  notes: string | null;
  /** Trajetória das notas avaliadas (ex.: [62, 74, 81, 81]) — mostra subida e plateau. */
  trajectory: number[];
}

/** Pontua um conteúdo; null quando o avaliador está indisponível. */
export type ScoreFn = (content: GeneratedContent) => Promise<QualityVerdict | null>;

/** Reescreve um conteúdo priorizando a crítica recebida (pode ser ""). */
export type RefineFn = (
  content: GeneratedContent,
  critique: string
) => Promise<GeneratedContent>;

/**
 * Aceita o candidato apenas se superar o melhor atual PELA MARGEM. Sem essa
 * trava, ruído de avaliação faria o loop "melhorar" para versões piores ou
 * equivalentes, queimando custo à toa.
 */
export function shouldReplace(
  candidate: number,
  best: number,
  margin: number
): boolean {
  return candidate > best + margin;
}

/**
 * Loop de otimização iterativa do conteúdo.
 *
 * @param draft   rascunho inicial (já válido contra o schema)
 * @param score   pontua um conteúdo (wrap de scoreContentQuality)
 * @param refine  reescreve um conteúdo dada a crítica (wrap de refineContent)
 * @param config  tetos e margens (default conservador)
 */
export async function optimizeContent(
  draft: GeneratedContent,
  score: ScoreFn,
  refine: RefineFn,
  config: OptimizeConfig = DEFAULT_OPTIMIZE_CONFIG
): Promise<OptimizeResult> {
  const maxRounds = Math.max(0, Math.floor(config.maxRounds));
  const patience = Math.max(1, Math.floor(config.patience));

  const initial = await score(draft);

  // Sem pontuação inicial (gate indisponível) → 1 passe de refino simples
  // (degradação graciosa = comportamento legado) e retorno sem nota.
  if (!initial) {
    console.warn(
      "[content-optimizer] avaliador indisponível — caindo para 1 refino simples"
    );
    const refined = await refine(draft, "").catch(() => draft);
    return { content: refined, score: null, notes: null, trajectory: [] };
  }

  // M-221 — rascunho já passa na régua → não gasta refine/score à toa.
  if (
    config.skipAtOrAbove !== undefined &&
    Number.isFinite(config.skipAtOrAbove) &&
    initial.score >= config.skipAtOrAbove
  ) {
    return {
      content: draft,
      score: initial.score,
      notes: initial.notes,
      trajectory: [initial.score],
    };
  }

  let best = { content: draft, score: initial.score, notes: initial.notes };
  const trajectory: number[] = [initial.score];
  let stale = 0;

  for (let round = 0; round < maxRounds; round++) {
    // Reescrita guiada pela crítica do editor-chefe (nota mais fraca primeiro).
    let candidate: GeneratedContent;
    try {
      candidate = await refine(best.content, best.notes);
    } catch {
      console.warn(
        "[content-optimizer] refino lançou — mantendo a melhor versão"
      );
      break; // refino falhou → fica com o melhor atual
    }

    // Refino devolveu o MESMO objeto (falha/no-op interno): reescrever de novo
    // daria o mesmo resultado — evita uma chamada de pontuação redundante.
    if (candidate === best.content) break;

    const verdict = await score(candidate);
    if (!verdict) {
      console.warn(
        "[content-optimizer] avaliador indisponível no meio do loop — mantendo a melhor versão"
      );
      break; // avaliador sumiu no meio → fica com o melhor atual
    }

    trajectory.push(verdict.score);

    if (shouldReplace(verdict.score, best.score, config.margin)) {
      best = { content: candidate, score: verdict.score, notes: verdict.notes };
      stale = 0;
    } else {
      stale++;
      if (stale >= patience) break; // plateau: parar antes de queimar custo em ruído
    }
  }

  return { content: best.content, score: best.score, notes: best.notes, trajectory };
}
