// src/generation/tweet-reel-hook.ts
//
// M-236 — a frase PT-BR do overlay do tweet-reel é o GANCHO do primeiro
// segundo: o overlay é um PNG estático composto desde o frame 0 (filtro
// `[bg][2:v]overlay=x=0:y=0` do tweet-reel-builder, sem `enable=`), então a
// frase já está na tela no frame 1 — o que faltava era ela ser CURTA o
// bastante pra ser lida de relance (o prompt pedia 15–25 palavras).
//
// Regras deste módulo (PURO, sem SDK):
//   • limite de palavras vem da flag TWEET_REEL_HOOK_MAX_WORDS (default 8;
//     0 = desligado → volta ao prompt antigo de 15–25 palavras);
//   • o piso é TWEET_REEL_HOOK_MIN_WORDS (5) — o mesmo do isUsablePhrase do
//     radar-autopilot; um teto abaixo disso faria toda frase ser descartada;
//   • NUNCA trunca a frase (cortar no meio quebra o sentido): entre as
//     variantes que o gerador devolveu, escolhe a 1ª que cabe; se nenhuma
//     cabe, fica com a mais curta e o chamador registra aviso.
import { envInt } from "../config/env.js";

/** Piso de palavras — alinhado ao isUsablePhrase (radar-autopilot). */
export const TWEET_REEL_HOOK_MIN_WORDS = 5;

/**
 * M-236 — teto de palavras do gancho do overlay. Default 8; 0 desliga (prompt
 * antigo de 15–25 palavras). Valores entre 1 e 4 sobem para o piso (5).
 */
export function tweetReelHookMaxWords(): number {
  const n = envInt("TWEET_REEL_HOOK_MAX_WORDS", 8);
  if (n === 0) return 0;
  return Math.max(TWEET_REEL_HOOK_MIN_WORDS, n);
}

/** Conta palavras separadas por espaço (números e "100%" contam como 1). */
export function countHookWords(text: string | null | undefined): number {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export interface HookPick {
  /** Variante escolhida (null quando nenhuma veio preenchida). */
  phrase: string | null;
  /** Palavras da variante escolhida. */
  words: number;
  /** false quando nenhuma variante coube no teto — o chamador avisa no log. */
  withinLimit: boolean;
}

/**
 * Escolhe o gancho entre as variantes devolvidas pelo gerador, na ordem
 * recebida (a principal primeiro). Com `maxWords` 0 (flag desligada) devolve a
 * 1ª preenchida, como antes. Senão: a 1ª com MIN ≤ palavras ≤ max; se nenhuma
 * cabe, a MAIS CURTA que ainda tem o piso (nunca trunca); se nenhuma tem o
 * piso, a 1ª preenchida (o filtro isUsablePhrase do chamador decide).
 */
export function pickHookPhrase(
  variants: ReadonlyArray<string | null | undefined>,
  maxWords: number
): HookPick {
  const filled = variants
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length > 0);
  if (filled.length === 0) return { phrase: null, words: 0, withinLimit: true };
  const pick = (phrase: string, withinLimit: boolean): HookPick => ({
    phrase,
    words: countHookWords(phrase),
    withinLimit,
  });
  if (maxWords <= 0) return pick(filled[0], true);

  const fits = filled.find((v) => {
    const n = countHookWords(v);
    return n >= TWEET_REEL_HOOK_MIN_WORDS && n <= maxWords;
  });
  if (fits) return pick(fits, true);

  const usable = filled.filter(
    (v) => countHookWords(v) >= TWEET_REEL_HOOK_MIN_WORDS
  );
  if (usable.length === 0) return pick(filled[0], false);
  const shortest = usable.reduce((a, b) =>
    countHookWords(b) < countHookWords(a) ? b : a
  );
  return pick(shortest, false);
}

/**
 * Trecho do prompt do radar que fixa o tamanho da frase. Com o teto ligado,
 * pede o gancho curto + uma variante `alt` ainda mais curta (mesma chamada —
 * nenhuma chamada extra de IA); desligado, devolve o texto antigo.
 */
export function hookPhrasePromptRule(maxWords: number): string {
  if (maxWords <= 0) {
    return (
      "Escreva UMA frase em português do Brasil, de 15 a 25 " +
      "palavras, que RECONTEXTUALIZA o vídeo pro nicho: "
    );
  }
  return (
    `Escreva UMA frase em português do Brasil, de ${TWEET_REEL_HOOK_MIN_WORDS} a ${maxWords} ` +
    "palavras NO MÁXIMO — ela é o GANCHO que aparece escrito NA TELA desde o " +
    "primeiro segundo do vídeo e precisa ser lida de relance (curta, concreta, " +
    "sem rodeio) — e devolva também em 'alt' uma variante AINDA MAIS CURTA da " +
    `mesma ideia (mínimo ${TWEET_REEL_HOOK_MIN_WORDS} palavras). A frase RECONTEXTUALIZA o vídeo pro nicho: `
  );
}
