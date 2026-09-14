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
