// src/orchestration/slot-material.ts
//
// M-214 — a decisão "que formato o MATERIAL do radar pede para este slot",
// PURA (o enqueue-for-active-accounts só lê o estoque e chama).
//
// ── POR QUE A LANE TWEET-PRINT NASCE DESLIGADA ────────────────────────────
// Medido em 14/09/2026 no banco inteiro: format='image' (tweet-print, M-167)
// publicou 7 vezes na vida com alcance 4, 4, 5, 5, 5, 6 e 7 — mediana 5, máximo
// 7 — contra mediana 145 do reel na mesma conta. Três revisores confirmaram
// (sem confundidor de período: na MESMA semana, image n=4 med 4,5 vs reel
// n=11 med 120). E cada tweet-print ainda gera 2 skips (Story + YouTube não
// aceitam imagem). Doutrina M-187: slot vazio > post morto. A lane continua
// existindo (curadoria manual em /radar e TWEET_PRINT_LANE=on religam), mas
// o piloto automático não a escolhe mais sozinho.

import { generatedFormatBlockedReason } from "./produce-media.js";

/** M-214 — env que religa a lane tweet-print no piloto (on|1|true). Default: off. */
export const TWEET_PRINT_LANE_ENV = "TWEET_PRINT_LANE";

/** M-214 — PURA: a lane tweet-print está habilitada para o piloto automático? */
export function tweetPrintLaneEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return /^(on|1|true)$/i.test((env[TWEET_PRINT_LANE_ENV] ?? "").trim());
}

export interface MaterialDoSlot {
  /** MATERIAL_FIRST ligado (default on desde o M-188). */
  materialFirst: boolean;
  /** Candidatos 'new' com vídeo baixável. */
  comVideo: number;
  /** Reels do radar já usados neste run. */
  reelsUsed: number;
  /** Teto de reels do radar por run (RADAR_MAX_REELS). */
  maxReels: number;
  /** Candidatos x-text com frase (matéria-prima do tweet-print). */
  xTextComFrase: number;
  /** Prints do radar já usados neste run. */
  printsUsed: number;
  /** Formatos que o plano/agenda da conta permite ('reel' | 'image' | 'carousel'). */
  allowed: readonly string[];
  /** M-214 — a lane tweet-print está habilitada? */
  tweetPrintLane: boolean;
}

/**
 * PURA — 'video' quando há clipe e cabe reel; 'image' só com a lane ligada e
 * material x-text; null = sem material (o rodízio/geração decide).
 * A ordem é a do M-188: olha o material, escolhe o formato; vídeo primeiro.
 */
export function decideMaterialFormat(i: MaterialDoSlot): "video" | "image" | null {
  if (!i.materialFirst) return null;
  if (i.comVideo > i.reelsUsed && i.reelsUsed < i.maxReels && i.allowed.includes("reel")) {
    return "video";
  }
  if (i.tweetPrintLane && i.xTextComFrase > i.printsUsed && i.allowed.includes("image")) {
    return "image";
  }
  return null;
}

/** M-220 — env que desliga a checagem pré-geração (off|0|false). Default: on. */
export const PREGEN_PRODUCIBLE_CHECK_ENV = "PREGEN_PRODUCIBLE_CHECK";

/**
 * M-220 — PURA: o slot que NENHUMA lane do radar serviu deve deixar de
 * disparar a geração por LLM? Devolve o motivo (vai para o emptyReason da
 * telemetria / o reason do enqueue-content) ou null = gerar normalmente.
 * Mesmo veredito do 'none' do produce-media (generatedFormatBlockedReason),
 * antecipado para antes das chamadas de LLM. O publicado é idêntico (nada);
 * só corta o gasto. PREGEN_PRODUCIBLE_CHECK=off volta ao fluxo antigo.
 */
export function pregenBlockedReason(
  forceFormat: string | undefined,
  env: Record<string, string | undefined> = process.env
): string | null {
  if (/^(off|0|false)$/i.test((env[PREGEN_PRODUCIBLE_CHECK_ENV] ?? "").trim())) {
    return null;
  }
  return generatedFormatBlockedReason(forceFormat, env);
}
