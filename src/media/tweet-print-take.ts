// src/media/tweet-print-take.ts
//
// M-179 — TAKE PRÓPRIO (análise/opinião "e daí?") do carrossel de print.
//
// PORQUÊ (M-179, inegociável): desde jul/2025 a Meta corta o alcance de conta
// que REPOSTA sem transformação. Um card de tweet + fotos originais é, aos olhos
// do algoritmo, um repost — sem comentário/análise próprios, o alcance despenca.
// Um slide de ANÁLISE PRÓPRIA em PT-BR (1-3 frases de opinião/contexto sobre a
// notícia) transforma o repost em conteúdo ORIGINAL. Por isso o take é
// OBRIGATÓRIO no carrossel de print e NUNCA pode ser vazio.
//
// Geração SEM chamada extra: a copy da legenda (generateTweetReelCopy) já é uma
// análise PT-BR ancorada no fato (gancho + o que aconteceu). Deriva-se o take
// dela (1-3 frases); se a copy falhou (429/slop → null) ou não sobrou frase
// útil, o FALLBACK DETERMINÍSTICO é a suggestedPhrase do candidato (ela já é
// recontextualização própria em PT-BR do radar) ou o ângulo humano (phrase).
// Toda a lógica é PURA — testável sem rede/DB e o assemble nunca lança por causa
// do take.

/** Teto de caracteres do take no slide (1-3 frases curtas cabem no template). */
const MAX_TAKE_CHARS = 280;

/** Piso de corpo: abaixo disso é lixo de parse ("ok"), não uma análise. */
const MIN_TAKE_CHARS = 12;

/**
 * PURA — pega as PRIMEIRAS 1-3 frases de um texto, respeitando o teto de chars.
 * Usada pra transformar a legenda inteira (gancho + fato + CTA) na análise
 * enxuta do slide (o CTA/hashtag do fim da legenda não entram no take).
 */
export function firstSentences(text: string, maxSentences = 3): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  // Split por fim-de-frase preservando o delimitador (mesma gramática do
  // firstCaptionSentence do assemble e do _image_headline do python).
  const parts = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  let out = "";
  for (const p of parts.slice(0, maxSentences)) {
    const next = out ? `${out} ${p}` : p;
    if (out && next.length > MAX_TAKE_CHARS) break;
    out = next;
    if (out.length >= MAX_TAKE_CHARS) break;
  }
  if (!out) out = t;
  if (out.length > MAX_TAKE_CHARS) {
    out = out.slice(0, MAX_TAKE_CHARS).replace(/\s+\S*$/, "").replace(/[,;:]$/, "");
    if (!/[.!?]$/.test(out)) out += "…";
  }
  return out.trim();
}

/** Corpo mínimo pra ser uma análise publicável (não lixo de parse). PURA. */
export function isUsableTake(take: string): boolean {
  return (take ?? "").trim().length >= MIN_TAKE_CHARS;
}

export interface PrintTakeInput {
  /** Legenda gerada pela IA (análise PT-BR ancorada no fato). null = IA falhou. */
  generatedCaption: string | null;
  /** Frase sugerida do candidato (recontextualização própria do radar). */
  suggestedPhrase: string | null;
  /** Ângulo humano opcional (campo de frase do card do radar). */
  phrase: string | null;
}

/**
 * M-179 — resolve o take do slide, em cascata, SEM chamada de IA extra:
 *   1. as 1-3 primeiras frases da legenda GERADA (a análise própria já pronta);
 *   2. FALLBACK DETERMINÍSTICO — suggestedPhrase do candidato (recontextualização
 *      PT-BR do radar) OU o ângulo humano (phrase). Sempre presente quando o
 *      candidato tem frase (o x-text do radar sempre traz uma).
 * Retorna null SÓ quando NADA é utilizável — o caller decide (M-179: sem take
 * viável, o carrossel segue sem o slide, nunca com um slide vazio). PURA.
 */
export function resolvePrintTake(input: PrintTakeInput): string | null {
  // 1) A legenda gerada É a análise — pega as 1-3 primeiras frases.
  if (input.generatedCaption) {
    const fromCaption = firstSentences(input.generatedCaption);
    if (isUsableTake(fromCaption)) return fromCaption;
  }
  // 2) Fallback determinístico: frase do radar > ângulo humano. Também enxugado
  //    pras 1-3 frases (a suggestedPhrase costuma ser 1 frase, mas o corte é
  //    seguro pra o slide não estourar).
  for (const raw of [input.suggestedPhrase, input.phrase]) {
    const candidate = firstSentences(raw ?? "");
    if (isUsableTake(candidate)) return candidate;
  }
  return null;
}
