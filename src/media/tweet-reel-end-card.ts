/**
 * tweet-reel-end-card.ts — M-237: CARD FINAL do tweet-reel com pergunta fácil
 * e emenda para o replay.
 *
 * O sinal mais fraco do perfil é COMENTÁRIO. Nos últimos ~2 s do reel a tela
 * mostra a MESMA pergunta FECHADA da legenda (uma palavra / A ou B / número —
 * a CTA do M-227/M-228, lida da legenda já composta). Legenda sem CTA fechada
 * (pergunta aberta, salvar, seguir ou a cota de 1/3 sem CTA do M-201) → sem
 * card: a tela nunca pergunta o que a legenda não pergunta.
 *
 * REPLAY — técnica escolhida: o card aparece em [D − 2,3 s, D − 0,3 s] e SOME
 * nos últimos 0,3 s. O que sobra na tela é exatamente o layout do frame 1
 * (card do tweet + frase-gancho do overlay, que ficam fixos o vídeo todo), e o
 * loop do Reels emenda sem "tela de encerramento" denunciando o fim. Zero
 * segundo a mais de duração, nenhum filtro novo além do drawtext que o M-235
 * já usa (sem fade/xfade/concat — nada que dependa de keyframe ou do probe
 * acertar a duração ao milésimo).
 *
 * Só texto na tela — NUNCA narração/voz (decisão do dono). Dentro da área
 * segura do Reels (mesmas réguas da legenda do M-235), entre o card do topo e
 * a faixa da legenda.
 *
 * Fase 14 (3a) — com a geometria v2 (TWEET_REEL_LAYOUT=v2) o card é centrado
 * onde a geometria manda (cardFinal: no meio da parte do vídeo que a legenda
 * não cobre, entre o título e a faixa da legenda) e a fonte encolhe se uma
 * linha não couber na largura útil. Sem a geometria, o filtro é o de sempre.
 *
 * Flag TWEET_REEL_END_CARD (default ON desde 2026-11-22, amostra aprovada pelo dono; =off desliga).
 */
import { envFlag } from "../config/env.js";
import { extractClosedCtaText } from "../generation/formula-guard.js";
import {
  CARD_BOTTOM,
  SAFE_BOTTOM,
  SAFE_LEFT,
  SAFE_RIGHT,
  balanceTwoLines,
  escapeSubtitleText,
  wrapSubtitleLines,
} from "./tweet-reel-subtitles.js";
import { fonteQueCabe, type CardFinalV2 } from "./tweet-reel-layout.js";

/** M-237 — liga o card final com pergunta no tweet-reel. Default ON (dono aprovou a amostra em 2026-11-22). */
export function tweetReelEndCardEnabled(): boolean {
  return envFlag("TWEET_REEL_END_CARD", true);
}

/** Quanto tempo a pergunta fica na tela (s). */
export const END_CARD_SECONDS = 2;
/** Respiro final sem card — a emenda do replay com o frame 1 (s). */
export const END_CARD_TAIL_SECONDS = 0.3;
/** Máximo de linhas: pergunta fácil é curta; maior que isso não vira card. */
export const END_CARD_MAX_LINES = 3;
/**
 * Caracteres por linha: 28 × 0,56 em × 46 px ≈ 720 px — cabe entre SAFE_LEFT
 * e SAFE_RIGHT com a caixa (mesma estimativa de glyph da legenda do M-235).
 */
export const END_CARD_MAX_LINE_CHARS = 28;
/**
 * Reel mais curto que isto não recebe card (a pergunta cobriria parte
 * relevante do clipe). O piso duro do builder já é 10 s; aqui é defesa.
 */
const MIN_REEL_SECONDS = 8;

const FONT_SIZE = 46;
const BOX_PAD = 18;
/**
 * Centro vertical do bloco: meio da faixa entre o card do topo (CARD_BOTTOM)
 * e o limite inferior da área segura — fica acima da legenda do M-235, que é
 * ancorada em SAFE_BOTTOM.
 */
const BLOCK_CENTER_Y = Math.round((CARD_BOTTOM + SAFE_BOTTOM) / 2) - 60;

/** Emoji não tem glyph na Inter-Bold (viraria quadrado na tela). */
function semEmoji(s: string): string {
  return s
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * PURA — a pergunta do card final a partir da legenda COMPOSTA do post, ou
 * null (sem card). Reaproveita a régua do M-227 (classifyCta) — a tela repete
 * a CTA da legenda, nunca inventa outra.
 */
export function endCardQuestionFromCaption(caption: string): string | null {
  const cta = extractClosedCtaText(caption);
  if (!cta) return null;
  const texto = semEmoji(cta);
  if (!texto) return null;
  const linhas = wrapSubtitleLines(texto, END_CARD_MAX_LINE_CHARS);
  return linhas.length > 0 && linhas.length <= END_CARD_MAX_LINES ? texto : null;
}

/** Janela [start, end] (s) do card num reel de `reelSeconds`; null = sem card. */
export function endCardWindow(
  reelSeconds: number | null
): { start: number; end: number } | null {
  if (reelSeconds === null || !Number.isFinite(reelSeconds)) return null;
  if (reelSeconds < MIN_REEL_SECONDS) return null;
  const end = reelSeconds - END_CARD_TAIL_SECONDS;
  return { start: end - END_CARD_SECONDS, end };
}

/**
 * y (topo do texto) de cada linha do bloco, centralizado em BLOCK_CENTER_Y.
 * Fase 14 (3a) — a geometria v2 passa o próprio centro e, quando a fonte
 * encolhe, o tamanho dela; sem eles, os valores de sempre.
 */
export function endCardLineY(
  nLines: number,
  centroY: number = BLOCK_CENTER_Y,
  fontSize: number = FONT_SIZE
): number[] {
  const lineH = Math.ceil(fontSize * 1.25);
  const step = lineH + 2 * BOX_PAD;
  const total = nLines * step;
  const top = centroY - Math.round(total / 2) + BOX_PAD;
  return Array.from({ length: nLines }, (_, i) => top + i * step);
}

function sec(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/**
 * PURA — filtros drawtext (separados por vírgula) do card final; "" quando não
 * há pergunta ou a duração do reel é desconhecida. Texto branco sobre caixa
 * escura, centralizado entre SAFE_LEFT e SAFE_RIGHT (coluna de botões livre).
 *
 * Fase 14 (3a) — `cartao` é o card final da geometria v2 (centro e largura
 * útil); ausente, o filtro de sempre.
 */
export function buildEndCardDrawtext(
  question: string | null | undefined,
  reelSeconds: number | null,
  fontClause: string,
  cartao?: CardFinalV2 | null
): string {
  const q = question ? semEmoji(question) : "";
  if (!q) return "";
  const janela = endCardWindow(reelSeconds);
  if (!janela) return "";
  const quebra = wrapSubtitleLines(q, END_CARD_MAX_LINE_CHARS);
  if (quebra.length === 0 || quebra.length > END_CARD_MAX_LINES) return "";
  // Duas linhas equilibradas ("sim ou não?" não fica pendurado sozinho).
  const linhas =
    quebra.length === 2 ? balanceTwoLines(quebra, END_CARD_MAX_LINE_CHARS) : quebra;
  if (cartao) return endCardDrawtextV2(linhas, janela, fontClause, cartao);
  const ys = endCardLineY(linhas.length);
  const center = SAFE_LEFT + SAFE_RIGHT;
  return linhas
    .map(
      (linha, i) =>
        `drawtext=${fontClause}text='${escapeSubtitleText(linha)}':expansion=none:` +
        `fontsize=${FONT_SIZE}:fontcolor=white:` +
        `box=1:boxcolor=black@0.78:boxborderw=${BOX_PAD}:` +
        `x='max(${SAFE_LEFT + BOX_PAD}\\,(${center}-text_w)/2)':y=${ys[i]}:` +
        `enable='between(t\\,${sec(janela.start)}\\,${sec(janela.end)})'`
    )
    .join(",");
}

/**
 * Fase 14 (3a) — o card na geometria v2: o mesmo estilo (branco sobre caixa a
 * 78%), centrado em `cartao.centroY` e na largura útil. A fonte de 46 px
 * encolhe só se uma linha (até 28 caracteres) não couber entre as margens —
 * pela medida da fonte, nenhum texto passa de x=850.
 */
function endCardDrawtextV2(
  linhas: readonly string[],
  janela: { start: number; end: number },
  fontClause: string,
  cartao: CardFinalV2
): string {
  const fontSize = fonteQueCabe(
    linhas,
    FONT_SIZE,
    cartao.direita - cartao.esquerda - 2 * BOX_PAD
  );
  const ys = endCardLineY(linhas.length, cartao.centroY, fontSize);
  const dobroDoCentro = cartao.esquerda + cartao.direita;
  return linhas
    .map(
      (linha, i) =>
        `drawtext=${fontClause}text='${escapeSubtitleText(linha)}':expansion=none:` +
        `fontsize=${fontSize}:fontcolor=white:` +
        `box=1:boxcolor=black@0.78:boxborderw=${BOX_PAD}:` +
        `x='max(${cartao.esquerda + BOX_PAD}\\,(${dobroDoCentro}-text_w)/2)':y=${ys[i]}:` +
        `enable='between(t\\,${sec(janela.start)}\\,${sec(janela.end)})'`
    )
    .join(",");
}
