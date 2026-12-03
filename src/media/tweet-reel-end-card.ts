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
 * Fase 14 (3d) — nas amostras para o dono (3 reels publicados, remontados na
 * v2), o card caiu em cima da cartela de encerramento do próprio vídeo — o
 * logotipo da Embo e o "HORIZON DRIVE" do jogo, centrados no quadro como o
 * card — e as letras deles apareciam no vão entre as caixas de cada linha; e a
 * pergunta de 3 linhas deixava o "não?" sozinho na última ("sim ou / não?").
 * Na v2 o card virou UM painel escuro atrás de todas as linhas (sem vão), com
 * a linha de base fixa da legenda v2, e as linhas são repartidas por igual
 * (linhasDoCardV2). Revisão do 3d: o painel é opaco — a 85% a cartela ainda
 * aparecia, escurecida, entre as linhas. A v1 não muda.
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
import {
  fonteQueCabe,
  tintaAbaixo,
  tintaAcima,
  type CardFinalV2,
} from "./tweet-reel-layout.js";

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

/**
 * Fase 14 (3d) — o painel do card na geometria v2: um retângulo só, atrás de
 * todas as linhas. Revisão do 3d — OPACO: a cartela branca do próprio vídeo,
 * que costuma estar bem ali no fim, não aparece atrás da pergunta. A 85% ela
 * ficava em ~44/255 e continuava legível entre as linhas (o "R I V E" do jogo
 * no 1159a6c5, o logotipo da Embo no 9f87b6f4); a 95%, medido nas amostras,
 * o logotipo ainda era um fantasma de 13–15/255 sobre o fundo preto. Sobre
 * vídeo claro, 95% e 100% já se viam iguais (um painel preto).
 */
export const END_CARD_V2_PAINEL = "black@1.0";
/** Espaço entre a tinta de uma linha e a da seguinte no painel v2, em em (46 px → 14 px). */
export const END_CARD_V2_ENTRE_LINHAS_EM = 0.3;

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
  // Fase 14 (3d) — na v2 as 3 linhas também são equilibradas.
  if (cartao) return endCardDrawtextV2(linhasDoCardV2(quebra), janela, fontClause, cartao);
  // Duas linhas equilibradas ("sim ou não?" não fica pendurado sozinho).
  const linhas =
    quebra.length === 2 ? balanceTwoLines(quebra, END_CARD_MAX_LINE_CHARS) : quebra;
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
 * Fase 14 (3d) — PURA: as linhas do card na geometria v2. O MESMO número de
 * linhas da quebra gulosa de 28 caracteres (`quebra`), com as palavras
 * repartidas por igual: a linha mais longa fica a mais curta possível e, no
 * empate, as linhas ficam mais parecidas. A quebra gulosa de 3 linhas deixava
 * a última com uma palavra — "Você usaria rascunho em 480p / pra renderizar
 * em 4K: sim ou / não?" vira "Você usaria rascunho / em 480p pra renderizar /
 * em 4K: sim ou não?". Nenhuma linha passa de 28 caracteres.
 */
export function linhasDoCardV2(quebra: readonly string[]): string[] {
  const n = quebra.length;
  if (n <= 1 || n > END_CARD_MAX_LINES) return [...quebra];
  const palavras = quebra.join(" ").split(" ").filter(Boolean);
  // Todas as partições em n linhas de pelo menos uma palavra (n ≤ 3 e a
  // pergunta é curta: no máximo algumas dezenas de candidatas).
  const particoes: number[][] = [];
  for (let a = 1; a < palavras.length; a++) {
    if (n === 2) particoes.push([0, a, palavras.length]);
    else for (let b = a + 1; b < palavras.length; b++) particoes.push([0, a, b, palavras.length]);
  }
  // A quebra gulosa é uma dessas partições (as linhas dela, até 28
  // caracteres cada): a de linha mais longa mínima nunca passa de 28.
  let melhor: { linhas: string[]; maior: number; desvio: number } | null = null;
  for (const limites of particoes) {
    const linhas = limites.slice(1).map((ate, i) => palavras.slice(limites[i], ate).join(" "));
    const maior = Math.max(...linhas.map((l) => l.length));
    const desvio = linhas.reduce((s, l) => s + (maior - l.length) ** 2, 0);
    if (!melhor || maior < melhor.maior || (maior === melhor.maior && desvio < melhor.desvio)) {
      melhor = { linhas, maior, desvio };
    }
  }
  return melhor ? melhor.linhas : [...quebra];
}

/**
 * Fase 14 (3a) — o card na geometria v2, centrado em `cartao.centroY` e na
 * largura útil. A fonte de 46 px encolhe só se uma linha (até 28 caracteres)
 * não couber entre as margens — pela medida da fonte, nenhum texto passa de
 * x=850.
 *
 * Fase 14 (3d) — UM painel (drawbox, END_CARD_V2_PAINEL) atrás de todas as
 * linhas, na largura útil inteira (painelDoCardV2), e o texto branco sem
 * caixa própria por cima: sem vão entre as caixas de cada linha e com o
 * painel opaco (revisão do 3d), o logotipo ou a cartela do fim do vídeo não
 * aparecem no meio da pergunta. As linhas usam a linha de base fixa da
 * legenda v2 (y = base − ascent), então o painel cobre a tinta de qualquer
 * linha, com ou sem acento e descendente.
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
  const painel = painelDoCardV2(linhas, cartao, fontSize);
  const enable = `enable='between(t\\,${sec(janela.start)}\\,${sec(janela.end)})'`;
  const dobroDoCentro = cartao.esquerda + cartao.direita;
  return [
    `drawbox=x=${painel.x}:y=${painel.y}:w=${painel.largura}:h=${painel.altura}:` +
      `color=${END_CARD_V2_PAINEL}:t=fill:${enable}`,
    ...linhas.map(
      (linha, i) =>
        `drawtext=${fontClause}text='${escapeSubtitleText(linha)}':expansion=none:` +
        `fontsize=${fontSize}:fontcolor=white:` +
        `x='max(${cartao.esquerda + BOX_PAD}\\,(${dobroDoCentro}-text_w)/2)':` +
        `y=${painel.linhasDeBase[i]}-ascent:${enable}`
    ),
  ].join(",");
}

/** O painel do card v2 e a linha de base de cada linha (px do canvas). */
export interface PainelDoCardV2 {
  x: number;
  y: number;
  largura: number;
  altura: number;
  linhasDeBase: number[];
}

/**
 * Fase 14 (3d) — PURA: o painel do card v2. Na vertical, centrado em
 * `cartao.centroY`, com a altura da tinta das linhas (tintaAcima/tintaAbaixo,
 * a régua da legenda v2), o espaço entre elas e o respiro de 18 px em cima e
 * embaixo. Na horizontal, a largura útil INTEIRA (de `esquerda` a `direita`,
 * x=60 a 850), não só a da pergunta: o logotipo do fim do vídeo fica centrado
 * no clipe (x=540) e passa das bordas de uma pergunta curta — nas amostras, o
 * "o" de "Embo" sobrava branco ao lado do "não?" com o painel da largura do
 * texto. O texto (centrado no meio da largura útil) fica no meio do painel.
 */
export function painelDoCardV2(
  linhas: readonly string[],
  cartao: CardFinalV2,
  fontSize: number
): PainelDoCardV2 {
  const acima = tintaAcima(fontSize);
  const abaixo = tintaAbaixo(fontSize);
  const entre = Math.round(END_CARD_V2_ENTRE_LINHAS_EM * fontSize);
  const n = Math.max(1, linhas.length);
  const altura = n * (acima + abaixo) + (n - 1) * entre + 2 * BOX_PAD;
  const y = cartao.centroY - Math.round(altura / 2);
  return {
    x: cartao.esquerda,
    y,
    largura: cartao.direita - cartao.esquerda,
    altura,
    linhasDeBase: Array.from({ length: n }, (_, i) => y + BOX_PAD + acima + i * (acima + abaixo + entre)),
  };
}
