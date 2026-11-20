// src/generation/first-line-guard.ts
//
// M-234 — A PRIMEIRA LINHA DA LEGENDA PRENDE SOZINHA.
//
// O feed do Instagram mostra ~125 caracteres da legenda antes do "... mais".
// Tudo o que vem depois só existe para quem já decidiu tocar. Se a primeira
// linha estoura esse corte, o leitor vê uma frase pela metade; se ela é vazia,
// só emoji, só hashtag ou uma abertura genérica, o espaço mais caro do post
// é desperdiçado. Comentário é o sinal mais fraco do perfil (7 em 24 mil de
// alcance) — e ninguém comenta o que não abriu.
//
// Defesa dupla, no padrão da casa:
//   • o PROMPT pede (FIRST_LINE_PROMPT_RULE, em tweet-reel-copy e build-prompt);
//   • a trava CONFERE: firstLineIssue mede, e repairFirstLine REFORMATA a
//     legenda final do tweet-reel quando a 1ª linha estoura — quebra na última
//     pontuação/espaço antes do limite e move o resto para a linha seguinte.
//     Nenhuma palavra é cortada, nenhuma chamada extra de LLM, nenhum conteúdo
//     muda (só a quebra de linha).
//
// Flag FIRST_LINE_GUARD (default: on). Módulo PURO salvo a leitura da flag.
import { isClicheOpener } from "./anti-slop-guard.js";
import { FORMULA_CRUTCHES } from "./formula-guard.js";
import { envFlag } from "../config/env.js";

/** M-234 — caracteres que o feed do Instagram mostra antes do "... mais". */
export const FIRST_LINE_MAX_CHARS = 125;

/** M-234 — liga a regra no prompt e o reparo determinístico (default: on). */
export function firstLineGuardEnabled(): boolean {
  return envFlag("FIRST_LINE_GUARD", true);
}

/**
 * M-234 — regra explícita injetada nos prompts de legenda (pt-BR; o modelo
 * lida bem com a mistura de idiomas do build-prompt).
 */
export const FIRST_LINE_PROMPT_RULE =
  `M-234 — PRIMEIRA LINHA: a primeira linha da legenda tem no máximo ${FIRST_LINE_MAX_CHARS} caracteres ` +
  'e precisa fazer sentido sozinha: o fato mais forte (é só o que o feed mostra antes do "... mais"). ' +
  "Nunca abra com linha vazia, só emoji, só hashtag ou frase genérica.";

export type FirstLineIssueKind = "too_long" | "empty" | "emoji_only" | "hashtag_only" | "generic";

export interface FirstLineIssue {
  kind: FirstLineIssueKind;
  /** A primeira linha medida (já sem espaços nas pontas). */
  line: string;
  /** Tamanho em code points (emoji conta 1, como o leitor vê). */
  length: number;
}

/** Tamanho em code points — emoji não vira 2 por causa do UTF-16. */
function cpLength(s: string): number {
  return Array.from(s).length;
}

/**
 * PURA — a primeira linha visível da legenda. Linhas em branco no topo contam
 * como "primeira linha vazia" (o IG mostra o vazio), então NÃO são puladas.
 */
export function extractFirstLine(caption: string): string {
  return ((caption ?? "").split(/\r?\n/)[0] ?? "").trim();
}

/**
 * M-234 — PURA. Diagnostica a 1ª linha da legenda; null quando ela passa.
 * Ordem: vazia → só hashtag → só emoji → longa demais → genérica.
 * "Genérica" reutiliza os detectores existentes (abertura-clichê do anti-slop
 * e as muletas medidas do M-201).
 */
export function firstLineIssue(caption: string): FirstLineIssue | null {
  const line = extractFirstLine(caption);
  const length = cpLength(line);
  const issue = (kind: FirstLineIssueKind): FirstLineIssue => ({ kind, line, length });

  if (!line) return issue("empty");
  const tokens = line.split(/\s+/).filter(Boolean);
  if (tokens.every((t) => t.startsWith("#"))) return issue("hashtag_only");
  // Sem nenhuma letra/dígito = só emoji/pontuação/símbolo.
  if (!/[\p{L}\p{N}]/u.test(line)) return issue("emoji_only");
  if (length > FIRST_LINE_MAX_CHARS) return issue("too_long");
  if (isClicheOpener(line) || FORMULA_CRUTCHES.some(({ re }) => re.test(line))) {
    return issue("generic");
  }
  return null;
}

/** Piso da quebra por pontuação: abaixo disso a 1ª linha fica rala demais. */
const MIN_BREAK_AT = 40;

/**
 * Índice (em code points) onde quebrar uma linha longa, ou -1 se não há
 * quebra sem cortar palavra. Preferência: fim de frase (. ! ? … : ;) →
 * vírgula/travessão → último espaço. O caractere de pontuação fica na 1ª linha.
 */
function findBreak(chars: string[], max: number): number {
  // O espaço em `max` (logo após o limite) também serve: a 1ª linha teria
  // exatamente `max` caracteres.
  const lastSpaceUpTo = (pred: (prev: string) => boolean, min: number): number => {
    for (let i = Math.min(max, chars.length - 1); i >= min; i--) {
      if (/\s/.test(chars[i]) && pred(chars[i - 1] ?? "")) return i;
    }
    return -1;
  };
  const fimDeFrase = lastSpaceUpTo((p) => /[.!?…:;]/.test(p), MIN_BREAK_AT);
  if (fimDeFrase > 0) return fimDeFrase;
  const pausa = lastSpaceUpTo((p) => /[,—–]/.test(p), MIN_BREAK_AT);
  if (pausa > 0) return pausa;
  return lastSpaceUpTo(() => true, 1);
}

/**
 * M-234 — PURA. Se a 1ª linha passa de FIRST_LINE_MAX_CHARS, quebra na última
 * pontuação/espaço antes do limite e move o resto para a linha seguinte (o
 * restante da legenda fica intacto). Nunca corta palavra: sem espaço antes do
 * limite (ex.: URL gigante), devolve a legenda como veio. Só reformata — o
 * texto, letra a letra, é o mesmo (fora o espaço que vira quebra de linha).
 */
export function repairFirstLine(caption: string, max: number = FIRST_LINE_MAX_CHARS): string {
  const text = caption ?? "";
  const nl = text.search(/\r?\n/);
  const rawFirst = nl === -1 ? text : text.slice(0, nl);
  const tail = nl === -1 ? "" : text.slice(nl);
  const first = rawFirst.trim();
  const chars = Array.from(first);
  if (chars.length <= max) return text;

  const cut = findBreak(chars, max);
  if (cut <= 0) return text;
  const head = chars.slice(0, cut).join("").trimEnd();
  const rest = chars.slice(cut).join("").trimStart();
  return rest ? `${head}\n${rest}${tail}` : `${head}${tail}`;
}
