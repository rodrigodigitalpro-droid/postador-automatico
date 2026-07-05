// src/generation/format-rotation.ts
//
// M-69 — RODÍZIO DE FORMATO DO AUTOPILOT.
//
// Problema: deixar a IA escolher o formato livremente puxa tudo pra CARROSSEL
// (descrito com 3 sub-estilos ricos no prompt) e quase nunca gera REEL (vídeo
// narrado, o formato de MAIOR alcance). Resultado real observado: 11 carrossel,
// 5 imagem, 0 reel automático.
//
// Solução: o autopilot DECIDE o formato por post num rodízio equilibrado e
// FORÇA a geração nesse formato, em vez de confiar no "varie" mole do prompt.
//
// Regra: menos-usado na janela recente vence; empate desempata por LRU (o usado
// há mais tempo entra primeiro). Formato nunca usado vence na hora → reels
// aparecem rápido e a distribuição converge para ~1/3 de cada (carousel/image/
// video). 'text' (Threads, lane separada) é ignorado.

/** Formatos que a GERAÇÃO emite. 'video' vira 'reel' depois (produce-media). */
export type GenFormat = "image" | "carousel" | "video";

/**
 * Vocabulário PRODUZIDO/prometido (igual a web/lib/plans.ts e src/billing/
 * plan-formats.ts): reel, não video. O gating por plano fala nessa língua; o
 * rodízio fala GenFormat (video). A ponte é feita abaixo (allowedToGen).
 */
export type ProducedFormat = "image" | "carousel" | "reel";

const ROTATION: readonly GenFormat[] = ["carousel", "image", "video"];

/** Ponte de vocabulário: 'reel' (plano) → 'video' (geração); resto passa igual. */
function allowedToGen(allowed: readonly ProducedFormat[]): GenFormat[] {
  return allowed.map((f) => (f === "reel" ? "video" : f));
}

/** No histórico, a geração 'video' aparece como 'reel' (formato PRODUZIDO). */
function matches(historyItem: string, f: GenFormat): boolean {
  return historyItem === f || (f === "video" && historyItem === "reel");
}

/** Quantas vezes o formato apareceu na janela. */
function countIn(window: string[], f: GenFormat): number {
  return window.filter((h) => matches(h, f)).length;
}

/** Índice da ÚLTIMA ocorrência na janela (-1 = nunca → entra primeiro). */
function lastIndexIn(window: string[], f: GenFormat): number {
  for (let i = window.length - 1; i >= 0; i--) {
    if (matches(window[i], f)) return i;
  }
  return -1;
}

/**
 * Escolhe o PRÓXIMO formato a gerar, equilibrando a janela recente.
 * @param history formatos PRODUZIDOS recentes (mais antigo → mais novo), ex.:
 *   ["carousel","reel","image","carousel"]. 'text' é ignorado.
 * @param allowed M-109 #escada-de-formatos — formatos que o PLANO libera
 *   (vocabulário produzido: image/carousel/reel). Default = todos os 3
 *   (retrocompat: chamadas antigas sem gating seguem rodando com a ROTATION
 *   cheia). O rodízio só escolhe entre a interseção ROTATION ∩ allowed; se a
 *   interseção ficar vazia (plano sem nenhum formato do rodízio) → 'image',
 *   o piso do produto (nunca zera a geração).
 */
export function pickNextFormat(
  history: string[],
  allowed: readonly ProducedFormat[] = ["image", "carousel", "reel"],
): GenFormat {
  const window = (history ?? []).filter((h) => h !== "text").slice(-6);
  const allowedGen = new Set(allowedToGen(allowed));
  const pool = ROTATION.filter((f) => allowedGen.has(f));
  if (pool.length === 0) return "image"; // fail-safe: piso do produto
  return [...pool].sort((a, b) => {
    const diff = countIn(window, a) - countIn(window, b);
    if (diff !== 0) return diff; // menos-usado primeiro
    return lastIndexIn(window, a) - lastIndexIn(window, b); // empate: usado há mais tempo
  })[0];
}
