// src/media/silence-cut.ts
//
// F1.D — CORTE DE SILÊNCIO (ritmo). Núcleo PURO e testável: detecta os "buracos"
// de silêncio entre palavras (pausas longas) e remapeia os timestamps das
// palavras para a NOVA timeline (mais curta) depois que esses trechos forem
// removidos do MP4 base. O corte ffmpeg em si (reescreve rosto+áudio juntos)
// vive no video-builder e usa estas funções. Tudo determinístico.
//
// Por quê: pausas longas arrastam o reel. Removê-las (deixando um "respiro" nas
// bordas) dá ritmo de short-form sem cortar a fala. Os timestamps precisam ser
// remapeados senão a legenda/EDL voltam a dessincronizar.

/** Intervalo (segundos) a REMOVER do clipe (um buraco de silêncio). */
export interface SilenceGap {
  start: number;
  end: number;
}

export const SILENCE_MIN_GAP_SEC = 0.6; // só corta pausas MAIORES que isto
export const SILENCE_EDGE_PAD_SEC = 0.15; // respiro mantido em cada borda

/**
 * Detecta os buracos de silêncio entre palavras consecutivas cuja pausa excede
 * `minGapSec`. Mantém `edgePadSec` de respiro em cada borda (não cola a fala).
 * Retorna os intervalos a REMOVER, ordenados e sem sobreposição. PURA.
 */
export function detectSilences(
  words: ReadonlyArray<{ start: number; end: number }>,
  minGapSec = SILENCE_MIN_GAP_SEC,
  edgePadSec = SILENCE_EDGE_PAD_SEC
): SilenceGap[] {
  const sorted = [...words].sort((a, b) => a.start - b.start);
  const gaps: SilenceGap[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = sorted[i + 1].start - sorted[i].end;
    if (gap <= minGapSec) continue;
    const start = sorted[i].end + edgePadSec;
    const end = sorted[i + 1].start - edgePadSec;
    if (end - start > 0.05) {
      gaps.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) });
    }
  }
  return gaps;
}

/** Soma (segundos) de tudo que será removido. PURA. */
export function totalRemoved(gaps: ReadonlyArray<SilenceGap>): number {
  return Number(
    gaps.reduce((s, g) => s + Math.max(0, g.end - g.start), 0).toFixed(3)
  );
}

/**
 * Remapeia timestamps para a timeline ENCURTADA após remover `removed`. Cada
 * instante perde o total removido ANTES dele; instantes que caíssem DENTRO de um
 * buraco colapsam para a borda esquerda (raro, dado o respiro). PURA.
 */
export function remapTime(t: number, removed: ReadonlyArray<SilenceGap>): number {
  let shift = 0;
  for (const g of removed) {
    if (g.end <= t) shift += g.end - g.start;
    else if (g.start < t && t < g.end) shift += t - g.start;
  }
  return Number((t - shift).toFixed(3));
}

/**
 * Remapeia os words (start/end) para a timeline encurtada. Preserva os demais
 * campos (word, etc.). PURA.
 */
export function remapWordsAfterSilenceCut<
  T extends { start: number; end: number },
>(words: ReadonlyArray<T>, removed: ReadonlyArray<SilenceGap>): T[] {
  const sorted = [...removed].sort((a, b) => a.start - b.start);
  return words.map((w) => ({
    ...w,
    start: remapTime(w.start, sorted),
    end: remapTime(w.end, sorted),
  }));
}

/**
 * Segmentos a MANTER (complemento de `removed`) em [0, duration] — é o que o
 * ffmpeg concatena para reescrever o clipe sem os silêncios. PURA.
 */
export function keptSegments(
  removed: ReadonlyArray<SilenceGap>,
  duration: number
): SilenceGap[] {
  if (duration <= 0) return [];
  const sorted = [...removed]
    .filter((g) => g.end > 0 && g.start < duration)
    .sort((a, b) => a.start - b.start);
  const kept: SilenceGap[] = [];
  let cursor = 0;
  for (const g of sorted) {
    const s = Math.max(0, g.start);
    if (s > cursor) kept.push({ start: Number(cursor.toFixed(3)), end: Number(s.toFixed(3)) });
    cursor = Math.max(cursor, Math.min(duration, g.end));
  }
  if (cursor < duration) {
    kept.push({ start: Number(cursor.toFixed(3)), end: Number(duration.toFixed(3)) });
  }
  return kept;
}
