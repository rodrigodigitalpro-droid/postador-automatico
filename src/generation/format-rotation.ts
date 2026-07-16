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

// M-141 (CÉREBRO VIRAL, referencias/internas/cerebro-viral-2026.md) — pesos do
// mix medido: reel = DESCOBERTA (55% das views vêm de não-seguidores; reach
// +36% vs carrossel) → 2 vagas; carrossel = SAVES/engajamento (ER 1,92% vs
// 0,50%) → 1 vaga; imagem única = -17% engajamento YoY e 0 recomendado →
// peso 0 = FORA do rodízio automático (segue viva no "Gerar agora"/manual e
// como fail-safe quando o plano só libera imagem). Resultado do rodízio:
// ~2/3 reel + ~1/3 carrossel, o mix 60-70/20-30 da pesquisa.
const ROTATION_WEIGHTS: Record<GenFormat, number> = {
  video: 2,
  carousel: 1,
  image: 0,
};

// review M-141 — plano SEM reel liberado (ou REEL_AUTOPILOT=off): 100%
// carrossel viraria monotonia (o próprio prompt manda variar). Sem o formato
// de descoberta, o mix vira carrossel-pesado com imagem como respiro.
const NO_VIDEO_WEIGHTS: Record<GenFormat, number> = {
  video: 0,
  carousel: 2,
  image: 1,
};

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
  // M-141 — pesos contextuais: com reel liberado, mix 2/3 reel + 1/3
  // carrossel (imagem fora); sem reel, carrossel-pesado com imagem de respiro.
  const weights = allowedGen.has("video") ? ROTATION_WEIGHTS : NO_VIDEO_WEIGHTS;
  const pool = ROTATION.filter((f) => allowedGen.has(f) && weights[f] > 0);
  if (pool.length === 0) {
    // Plano só libera formatos fora do rodízio → o piso do produto continua
    // sendo publicar o que o plano permite.
    const fallback = ROTATION.filter((f) => allowedGen.has(f));
    return fallback[0] ?? "image";
  }
  // Menos-usado RELATIVO AO PESO primeiro (count/peso): com janela 6 e pesos
  // 2:1, converge pra ~4:2. Empate: LRU (usado há mais tempo).
  return [...pool].sort((a, b) => {
    const ratioA = countIn(window, a) / weights[a];
    const ratioB = countIn(window, b) / weights[b];
    if (ratioA !== ratioB) return ratioA - ratioB;
    return lastIndexIn(window, a) - lastIndexIn(window, b);
  })[0];
}
