/**
 * scriptToSlides — Converte script de video (string) em array de slides (string[]).
 *
 * Algoritmo:
 * 1. Split por pontuacao final (.!?) seguida de whitespace
 * 2. Guard minimo: se < 3 slides, re-split por virgula/ponto-e-virgula
 * 3. Guard maximo: se > 15 slides, merge de pares consecutivos
 *
 * Ownership: pipeline-run (Phase 5). video-task sempre recebe slides[] ja processado.
 * Documentado em docs/interface-contracts.md (Contract 2).
 */
export function scriptToSlides(script: string): string[] {
  // Step 1: Split on sentence-ending punctuation followed by whitespace
  let slides = script
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim().length > 0);

  // Step 2: Guard minimum — if fewer than 3 slides, re-split on clauses
  if (slides.length < 3) {
    slides = script
      .split(/[,;]\s+/)
      .filter((s) => s.trim().length > 0);
  }

  // Step 3: Guard maximum — if more than 15 slides, merge consecutive pairs
  if (slides.length > 15) {
    const merged: string[] = [];
    for (let i = 0; i < slides.length; i += 2) {
      if (i + 1 < slides.length) {
        merged.push(slides[i] + " " + slides[i + 1]);
      } else {
        merged.push(slides[i]);
      }
    }
    slides = merged;
  }

  return slides;
}
