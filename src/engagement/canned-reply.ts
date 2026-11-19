// src/engagement/canned-reply.ts
//
// M-224 — RESPOSTA PRONTA (SEM LLM) PARA COMENTÁRIO TRIVIAL.
//
// Boa parte dos comentários é só emoji ("🔥🔥", "👏") ou elogio curto ("amei",
// "que lindo", "muito top!"). Gastar uma chamada do Gemini (cota grátis
// apertada) pra responder isso é desperdício: a resposta boa é sempre do mesmo
// tipo — agradecer e devolver uma pergunta leve que puxe conversa (o sinal de
// engajamento que o algoritmo valoriza).
//
// PURA (sem rede). Flag COMMENT_REPLY_CANNED (default OFF) é lida no chamador.
// Toda resposta passa por detectHardSlopInText: se algum dia uma frase do
// conjunto bater na trava, devolvemos null e o fluxo cai na IA (nunca publica
// slop).
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";

/** Conjunto fixo pt-BR — agradece e devolve uma pergunta. */
export const CANNED_REPLIES: readonly string[] = [
  "Que bom que você curtiu! Qual parte mais fez sentido pra você?",
  "Obrigado pelo carinho! Tem algum tema que você quer ver por aqui?",
  "Fico feliz que gostou! Você já tinha passado por isso?",
  "Valeu demais! O que você achou mais útil?",
  "Que alegria ler isso! Quer que a gente aprofunde esse assunto?",
  "Obrigado! Me conta: isso tem a ver com o seu dia a dia?",
];

/** Elogios aceitos (sem acento, minúsculos). */
const PRAISE_WORDS = new Set([
  "amei", "adorei", "amo", "lindo", "linda", "lindos", "lindas", "top",
  "show", "perfeito", "perfeita", "incrivel", "maravilhoso", "maravilhosa",
  "sensacional", "demais", "parabens", "arrasou", "arrasando", "massa",
  "otimo", "otima", "excelente", "maravilha", "lindeza", "fantastico",
  "fantastica", "espetacular", "brabo", "bom", "boa", "legal", "util",
  "obrigado", "obrigada", "valeu", "uau", "amando",
]);

/** Palavras de apoio que podem acompanhar o elogio ("que lindo", "muito top"). */
const FILLER_WORDS = new Set([
  "que", "q", "muito", "mt", "mto", "muuito", "ficou", "esta", "ta", "tao",
  "mais", "super", "post", "conteudo", "isso", "simplesmente", "o", "a", "e",
]);

const MAX_PRAISE_WORDS = 3;

/** Emoji / pictograma (inclui modificadores de tom, ZWJ e seletor de variação). */
const EMOJI_ONLY_RE =
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|‍|️|\s)+$/u;

/** Classifica o comentário como trivial (emoji puro / elogio curto). PURA. */
export function isTrivialComment(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  if (EMOJI_ONLY_RE.test(t)) return true;

  const words = t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // Remove emoji e pontuação; mantém letras/números/espaços.
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > MAX_PRAISE_WORDS) return false;
  // Letra repetida ("lindooo", "toppp") conta como a palavra base.
  const norm = words.map((w) => w.replace(/(\p{L})\1{2,}/gu, "$1"));
  if (!norm.some((w) => PRAISE_WORDS.has(w))) return false;
  return norm.every((w) => PRAISE_WORDS.has(w) || FILLER_WORDS.has(w));
}

/** Hash estável (FNV-1a) — escolhe a frase de forma determinística por comentário. */
function stableIndex(seed: string, size: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % size;
}

/**
 * Resposta pronta para comentário trivial, ou null (o chamador segue para a
 * IA). `seed` (ex.: id do comentário) varia a frase sem aleatoriedade. PURA.
 */
export function cannedReplyFor(text: string, seed: string): string | null {
  if (!isTrivialComment(text)) return null;
  const reply = CANNED_REPLIES[stableIndex(seed || text, CANNED_REPLIES.length)];
  if (detectHardSlopInText(reply).length > 0) return null;
  return reply;
}
