/**
 * tweet-reel-layout.ts — Fase 14 (3a): a GEOMETRIA v2 do tweet-reel, num lugar só.
 *
 * O pedido do dono: "as legendas devem ficar na parte inferior da tela e bem
 * visíveis pra não atrapalhar o vídeo e o entendimento". No v1 o canvas preto
 * 1080x1920 reserva 40% da altura para o título, centraliza o vídeo no resto e
 * queima a legenda de 44 px POR CIMA do vídeo. Aqui sai a geometria nova:
 *   • título no topo da área segura do Instagram (de y=230 até TITULO_BASE_V2);
 *   • vídeo logo abaixo do título;
 *   • fonte horizontal (15 de 16 dos reels medidos): a faixa da legenda fica
 *     ABAIXO do vídeo e acima de y=1440 — a legenda não cobre o vídeo;
 *   • fonte 3:2, 5:4, quadrada ou vertical: a faixa não cabe, e a legenda vai
 *     para a base da área segura, sobre o vídeo, com caixa escura;
 *   • legenda de 58 px (era 44), até 24 caracteres por linha (eram 34) e 2
 *     linhas, branca sobre caixa escura, centralizada na largura útil (de x=60
 *     a x=850 — os botões do Instagram ocupam a direita);
 *   • card final e faixa do Story reposicionados pela mesma geometria.
 *
 * Área segura do Instagram no canvas 1080x1920: topo 230, base 1440 e direita
 * 850. Nenhum texto do v2 cai fora dela. Tudo aqui é PURO (testável sem ffmpeg),
 * com as dimensões em números pares (o yuv420p do ffmpeg exige), exceto
 * geometriaDoTweetReel, que sonda o clipe.
 *
 * MEDIDA DO TEXTO: a largura vem dos avanços REAIS da fonte que o drawtext
 * desenha, não de um palpite por caractere. O arquivo Inter-Bold.ttf do projeto
 * é a Inter VARIÁVEL (eixos opsz e wght): o generate_image.py escolhe o peso
 * 700, mas o drawtext do ffmpeg abre a instância padrão (wght 400, opsz 14) —
 * a legenda queimada sai no peso regular. A tabela abaixo é dessa instância
 * (tabelas cmap e hmtx do arquivo, conferidas com o Pillow em 02/12/2026).
 *
 * Flag TWEET_REEL_LAYOUT (v1 | v2, default v1): v1 = o vídeo de hoje, byte a
 * byte. A v2 vale só para a conta do dono (VIRAL_RADAR_USER_ID).
 */
import { envEnum } from "../config/env.js";
import { displaySize, probeMedia, type MediaProbe } from "./media-probe.js";

/** Versões da geometria do tweet-reel. */
export const TWEET_REEL_LAYOUTS = ["v1", "v2"] as const;
export type TweetReelLayoutVersao = (typeof TWEET_REEL_LAYOUTS)[number];

/** Fase 14 (3a) — qual geometria o tweet-reel usa. Default v1 (o vídeo de hoje). */
export function tweetReelLayout(): TweetReelLayoutVersao {
  return envEnum("TWEET_REEL_LAYOUT", TWEET_REEL_LAYOUTS, "v1");
}

// ── Canvas e área segura ───────────────────────────────────────────────────
export const CANVAS_LARGURA = 1080;
export const CANVAS_ALTURA = 1920;

/**
 * Área segura do Instagram no canvas 1080x1920 (14-ESPEC, Etapa 3): acima de
 * y=230 ficam o nome da conta e o "Reels"; abaixo de y=1440, a legenda do post
 * e o áudio; à direita de x=850, na metade de baixo, os botões de curtir,
 * comentar e compartilhar. À esquerda não há botão: 60 px são só o respiro da
 * borda (o mesmo SAFE_LEFT da legenda do v1).
 */
export const AREA_SEGURA = { topo: 230, base: 1440, esquerda: 60, direita: 850 } as const;

/**
 * Onde a faixa do título pode terminar, no máximo. É a conta do vídeo 16:9 na
 * largura toda (1080x608) com a faixa de 2 linhas da legenda embaixo:
 * 1440 − 196 (faixa) − 8 (respiro) − 608 (vídeo) − 16 (respiro) = 612. O
 * overlay do título (generate_image.py, `title_bottom`) não desenha abaixo
 * daqui; com um título mais curto (item 3b), o vídeo sobe junto.
 */
export const TITULO_BASE_V2 = 612;
/** Respiro entre a base do título e o topo do vídeo. */
export const RESPIRO_TITULO_VIDEO = 16;
/** Respiro entre a base do vídeo e o topo da faixa da legenda (modo "abaixo"). */
export const RESPIRO_VIDEO_LEGENDA = 8;
/** Respiro do card final e da faixa do Story em relação ao título e à legenda. */
export const RESPIRO_TEXTO = 16;
/**
 * Fonte um pouco mais alta que 16:9 (ex.: 848x480 → 1080x611; o 4K de
 * 3692x2160 que o X entrega → 1080x632) ainda deixa a legenda abaixo do vídeo:
 * o vídeo perde até 5% da largura para caber. Acima disso (16:10, 3:2, 5:4,
 * quadrada, vertical), a legenda vai sobre o vídeo. Revisão do 3a: com 3%, o
 * 3692x2160 (3,9% acima) caía no "sobre" com o vídeo terminando só 16 px abaixo
 * do topo da faixa — a caixa da 1ª linha tapava a borda de baixo do clipe.
 */
export const TOLERANCIA_ABAIXO = 0.05;

// ── Legenda v2 ─────────────────────────────────────────────────────────────
export const LEGENDA_V2_FONTE = 58;
export const LEGENDA_V2_MAX_CHARS = 24;
export const LEGENDA_V2_MAX_LINHAS = 2;
/** Respiro da caixa escura em volta do texto (boxborderw do drawtext). */
export const LEGENDA_V2_PAD = 14;
/**
 * Caixa preta a 80%: sobre um vídeo branco o fundo fica em ~51/255 e o
 * contraste do texto branco passa de 12:1 (a v1 usava 62%, ~6:1).
 */
export const LEGENDA_V2_CAIXA = "black@0.80";
/** Fonte mínima quando uma linha larga demais (caixa alta, por exemplo) precisa encolher. */
export const LEGENDA_V2_FONTE_MINIMA = 20;
/**
 * Tinta da Inter acima e abaixo da linha de base, em em, nos caracteres do
 * português (maiúscula acentuada sobe 0,942 em; "g" desce 0,216 em). Com a
 * linha de base fixa (y = base − ascent no drawtext), as caixas de duas linhas
 * nunca se sobrepõem e a linha não pula de altura entre uma tela e outra.
 */
export const LEGENDA_TINTA_ACIMA_EM = 0.95;
export const LEGENDA_TINTA_ABAIXO_EM = 0.23;

/** Tinta acima da linha de base (px) numa fonte de `fontSize`. */
export function tintaAcima(fontSize: number): number {
  return Math.ceil(LEGENDA_TINTA_ACIMA_EM * fontSize);
}
/** Tinta abaixo da linha de base (px) numa fonte de `fontSize`. */
export function tintaAbaixo(fontSize: number): number {
  return Math.ceil(LEGENDA_TINTA_ABAIXO_EM * fontSize);
}
/** Distância entre as linhas de base de duas linhas seguidas (caixas encostadas). */
export function passoDaLinha(fontSize: number, pad: number = LEGENDA_V2_PAD): number {
  return tintaAcima(fontSize) + tintaAbaixo(fontSize) + 2 * pad;
}
/** Altura da faixa de `linhas` linhas, com as caixas: 2 linhas de 58 px → 196. */
export function alturaDaFaixa(
  linhas: number = LEGENDA_V2_MAX_LINHAS,
  fontSize: number = LEGENDA_V2_FONTE,
  pad: number = LEGENDA_V2_PAD
): number {
  return linhas * passoDaLinha(fontSize, pad);
}

// ── Card final e Story ─────────────────────────────────────────────────────
/**
 * Altura do maior card final (3 linhas de 46 px com a caixa de 18 px, régua
 * do tweet-reel-end-card): 3 × (58 + 36). Se a parte livre do vídeo for menor
 * que isso, o card é centrado na faixa livre entre o título e a legenda.
 */
export const CARD_FINAL_ALTURA_MAXIMA = 282;
/** Altura da faixa da CTA do Story (a do M-204d). */
export const STORY_FAIXA_ALTURA = 400;

// ── Medida do texto (Inter, instância padrão: wght 400, opsz 14) ───────────
/** unitsPerEm da Inter. */
const UNIDADES_POR_EM = 2048;
/** Avanços de U+0020 a U+007E, em unidades de 1/2048 em. */
const AVANCO_ASCII = [
  576, 589, 954, 1297, 1314, 2011, 1319, 614, 747, 747, 1026, 1355, 590, 942, 590, 738,
  1292, 833, 1249, 1265, 1323, 1215, 1270, 1159, 1267, 1270, 590, 618, 1355, 1355, 1355, 1047,
  1978, 1413, 1340, 1496, 1478, 1231, 1209, 1528, 1522, 550, 1169, 1376, 1158, 1850, 1543, 1566,
  1308, 1566, 1318, 1314, 1322, 1524, 1413, 2018, 1397, 1390, 1288, 747, 738, 747, 965, 934,
  661, 1150, 1254, 1170, 1254, 1194, 758, 1256, 1211, 496, 496, 1124, 496, 1794, 1210, 1228,
  1254, 1254, 771, 1081, 670, 1211, 1151, 1676, 1118, 1151, 1131, 873, 681, 873, 1355,
];
/** Avanços de U+00A0 a U+00FF (acentos do português incluídos). */
const AVANCO_LATIN1 = [
  576, 589, 1170, 1251, 1484, 1126, 553, 1164, 1210, 1872, 929, 1193, 1355, 1344, 1364, 978,
  933, 1355, 905, 913, 661, 1200, 1234, 590, 549, 623, 988, 1193, 1643, 1735, 1806, 1047,
  1413, 1413, 1413, 1413, 1413, 1413, 2035, 1496, 1231, 1231, 1231, 1231, 550, 550, 550, 550,
  1505, 1543, 1566, 1566, 1566, 1566, 1566, 1355, 1566, 1524, 1524, 1524, 1524, 1390, 1302, 1262,
  1150, 1150, 1150, 1150, 1150, 1150, 1879, 1170, 1194, 1194, 1194, 1194, 496, 496, 496, 496,
  1193, 1210, 1228, 1228, 1228, 1228, 1228, 1355, 1228, 1211, 1211, 1211, 1211, 1151, 1254, 1151,
];
/** Pontuação tipográfica que a tradução e o escape (’) usam. */
const AVANCO_EXTRA: Readonly<Record<number, number>> = {
  0x2018: 534, // ‘
  0x2019: 534, // ’
  0x201c: 902, // “
  0x201d: 902, // ”
  0x2013: 1024, // –
  0x2014: 2048, // —
  0x2026: 1770, // …
  0x2022: 1152, // •
  0x20ac: 1365, // €
  0x2122: 1251, // ™
};
/**
 * Caractere fora da tabela (emoji, outro alfabeto): mais largo que qualquer
 * glifo medido (o maior é 2152) — a conta erra para o lado seguro.
 */
const AVANCO_DESCONHECIDO = 2200;

function avancoDe(cp: number): number {
  if (cp >= 0x20 && cp <= 0x7e) return AVANCO_ASCII[cp - 0x20];
  if (cp >= 0xa0 && cp <= 0xff) return AVANCO_LATIN1[cp - 0xa0];
  return AVANCO_EXTRA[cp] ?? AVANCO_DESCONHECIDO;
}

/**
 * PURA — largura (px) que o drawtext ocupa com `texto` numa fonte de
 * `fontSize`. Soma os avanços da Inter e meio pixel por glifo (o ffmpeg 5.1 da
 * produção arredonda o avanço de cada glifo; o 8 local ainda aplica o kerning,
 * que estreita): a medida nunca fica abaixo da largura desenhada.
 */
export function larguraDoTexto(texto: string, fontSize: number): number {
  let unidades = 0;
  let glifos = 0;
  for (const ch of (texto ?? "").normalize("NFC")) {
    unidades += avancoDe(ch.codePointAt(0)!);
    glifos++;
  }
  return Math.ceil((unidades * fontSize) / UNIDADES_POR_EM + glifos * 0.5);
}

/**
 * PURA — o maior tamanho de fonte, até `maxima`, em que todas as `linhas`
 * cabem em `larguraUtil` px (piso LEGENDA_V2_FONTE_MINIMA). 24 caracteres de
 * português cabem em 58 px; linha em caixa alta pode pedir menos.
 */
export function fonteQueCabe(
  linhas: readonly string[],
  maxima: number,
  larguraUtil: number
): number {
  const maisLarga = Math.max(0, ...linhas.map((l) => larguraDoTexto(l, maxima)));
  if (maisLarga <= larguraUtil) return maxima;
  let f = Math.floor((maxima * larguraUtil) / maisLarga);
  while (f > LEGENDA_V2_FONTE_MINIMA && linhas.some((l) => larguraDoTexto(l, f) > larguraUtil)) {
    f--;
  }
  return Math.max(LEGENDA_V2_FONTE_MINIMA, f);
}

// ── Tipos da geometria ─────────────────────────────────────────────────────
/** Retângulo no canvas (x e y do canto de cima à esquerda). */
export interface Retangulo {
  x: number;
  y: number;
  largura: number;
  altura: number;
}

/** Faixa do canvas: de `topo` a `base` na vertical, de `esquerda` a `direita` para o texto. */
export interface Faixa {
  topo: number;
  base: number;
  esquerda: number;
  direita: number;
}

/**
 * "abaixo": a faixa da legenda fica entre a base do vídeo e y=1440, e a 1ª
 * linha encosta no topo dela (perto do vídeo). "sobre": a faixa fica na base
 * da área segura, por cima do vídeo, e a última linha encosta em y=1440 (tela
 * de 1 linha cobre menos vídeo).
 */
export type ModoDaLegenda = "abaixo" | "sobre";

export interface LegendaV2 extends Faixa {
  modo: ModoDaLegenda;
  /** Onde o bloco de linhas encosta dentro da faixa. */
  ancora: "topo" | "base";
  fontSize: number;
  /** Teto de caracteres por linha — é este que chega ao splitSubtitleScreens. */
  maxChars: number;
  maxLinhas: number;
  /** Respiro da caixa (boxborderw). */
  pad: number;
  /** boxcolor do drawtext. */
  caixa: string;
}

/** Card final: o bloco é centrado em `centroY`, entre `esquerda` e `direita`. */
export interface CardFinalV2 {
  centroY: number;
  esquerda: number;
  direita: number;
}

/** Faixa da CTA do Story (de ponta a ponta na horizontal). */
export interface FaixaDoStory {
  topo: number;
  altura: number;
}

export interface LayoutV2 {
  versao: "v2";
  /** Tamanho do clipe fonte como é exibido (já com a rotação). */
  fonte: { largura: number; altura: number };
  titulo: Faixa;
  video: Retangulo;
  legenda: LegendaV2;
  cardFinal: CardFinalV2;
  story: FaixaDoStory;
}

/** Número par mais próximo. */
function par(n: number): number {
  return 2 * Math.round(n / 2);
}

/** Maior par que não passa de `n`. */
function parAbaixo(n: number): number {
  return 2 * Math.floor(n / 2);
}

/** O clipe inteiro dentro de maxLargura × maxAltura (pares), sem cortar nem deformar. */
function conter(
  largura: number,
  altura: number,
  maxLargura: number,
  maxAltura: number
): { largura: number; altura: number } {
  const escala = Math.min(maxLargura / largura, maxAltura / altura);
  let l = par(largura * escala);
  let a = par(altura * escala);
  if (l > maxLargura) l -= 2;
  if (a > maxAltura) a -= 2;
  return { largura: Math.max(2, l), altura: Math.max(2, a) };
}

/**
 * PURA — a geometria v2 para um clipe de `largura` × `altura` (como é
 * exibido). `tituloBase` (opcional) é onde o título termina; sem ele, vale o
 * máximo TITULO_BASE_V2 (o overlay é desenhado para não passar dele).
 */
export function computeLayoutV2(entrada: {
  largura: number;
  altura: number;
  tituloBase?: number;
}): LayoutV2 {
  const { largura, altura } = entrada;
  if (!(Number.isFinite(largura) && largura > 0 && Number.isFinite(altura) && altura > 0)) {
    throw new RangeError(`tweet-reel-layout: tamanho do clipe inválido (${largura}x${altura})`);
  }
  const pedida = Number.isFinite(entrada.tituloBase) ? entrada.tituloBase! : TITULO_BASE_V2;
  const tituloBase = Math.min(TITULO_BASE_V2, Math.max(AREA_SEGURA.topo, parAbaixo(pedida)));
  const topoDoVideo = tituloBase + RESPIRO_TITULO_VIDEO;
  const faixaDaLegenda = alturaDaFaixa();

  // Fonte horizontal: a legenda cabe ABAIXO do vídeo, dentro da área segura?
  const alturaAbaixo =
    AREA_SEGURA.base - faixaDaLegenda - RESPIRO_VIDEO_LEGENDA - topoDoVideo;
  const alturaNaLarguraToda = (CANVAS_LARGURA * altura) / largura;
  const cabeAbaixo = alturaNaLarguraToda <= alturaAbaixo * (1 + TOLERANCIA_ABAIXO);

  const textoComum = {
    esquerda: AREA_SEGURA.esquerda,
    direita: AREA_SEGURA.direita,
    fontSize: LEGENDA_V2_FONTE,
    maxChars: LEGENDA_V2_MAX_CHARS,
    maxLinhas: LEGENDA_V2_MAX_LINHAS,
    pad: LEGENDA_V2_PAD,
    caixa: LEGENDA_V2_CAIXA,
  };

  let video: Retangulo;
  let legenda: LegendaV2;
  if (cabeAbaixo) {
    const v = conter(largura, altura, CANVAS_LARGURA, alturaAbaixo);
    // Vídeo + respiro + faixa centrados entre o título e a base da área segura
    // (com 16:9 e o título no máximo, não sobra nada: o bloco é exato).
    const sobra = AREA_SEGURA.base - topoDoVideo - (v.altura + RESPIRO_VIDEO_LEGENDA + faixaDaLegenda);
    const y = topoDoVideo + parAbaixo(Math.max(0, sobra) / 2);
    video = { x: par((CANVAS_LARGURA - v.largura) / 2), y, largura: v.largura, altura: v.altura };
    const topo = y + v.altura + RESPIRO_VIDEO_LEGENDA;
    legenda = { modo: "abaixo", ancora: "topo", topo, base: topo + faixaDaLegenda, ...textoComum };
  } else {
    // Não cabe: o vídeo inteiro logo abaixo do título (pode descer até o fim do
    // canvas, como no v1) e a legenda na base da área segura, sobre o vídeo.
    const v = conter(largura, altura, CANVAS_LARGURA, CANVAS_ALTURA - topoDoVideo);
    video = {
      x: par((CANVAS_LARGURA - v.largura) / 2),
      y: topoDoVideo,
      largura: v.largura,
      altura: v.altura,
    };
    legenda = {
      modo: "sobre",
      ancora: "base",
      topo: AREA_SEGURA.base - faixaDaLegenda,
      base: AREA_SEGURA.base,
      ...textoComum,
    };
  }

  // Faixa livre entre o título e a legenda: é nela que o card final e a CTA do
  // Story aparecem — nunca em cima da legenda (o 1º Story do M-204 caiu em
  // cima dela) nem do título.
  const livre = { topo: tituloBase + RESPIRO_TEXTO, base: legenda.topo - RESPIRO_TEXTO };

  // Card final: no meio da parte do vídeo que a legenda não cobre; se ela for
  // baixa demais para o maior card, no meio da faixa livre.
  const sobreOVideo = {
    topo: Math.max(livre.topo, video.y),
    base: Math.min(livre.base, video.y + video.altura),
  };
  const regiaoDoCard =
    sobreOVideo.base - sobreOVideo.topo >= CARD_FINAL_ALTURA_MAXIMA ? sobreOVideo : livre;
  const cardFinal: CardFinalV2 = {
    centroY: par((regiaoDoCard.topo + regiaoDoCard.base) / 2),
    esquerda: AREA_SEGURA.esquerda,
    direita: AREA_SEGURA.direita,
  };

  // Story: a faixa da CTA no meio da faixa livre (cobre o vídeo, que é a
  // estratégia do M-204c, sem tapar título nem legenda).
  const alturaLivre = livre.base - livre.topo;
  const alturaStory = Math.min(STORY_FAIXA_ALTURA, parAbaixo(alturaLivre));
  const story: FaixaDoStory = {
    topo: livre.topo + parAbaixo((alturaLivre - alturaStory) / 2),
    altura: alturaStory,
  };

  return {
    versao: "v2",
    fonte: { largura, altura },
    titulo: {
      topo: AREA_SEGURA.topo,
      base: tituloBase,
      esquerda: AREA_SEGURA.esquerda,
      direita: AREA_SEGURA.direita,
    },
    video,
    legenda,
    cardFinal,
    story,
  };
}

/**
 * Fase 14 (3b) — PURA: a mesma geometria com a base REAL do título, que o
 * overlay do título grande devolve (a tinta da última linha da frase). Sobe o
 * vídeo (e, com ele, a legenda, o card final e a faixa do Story) quando o
 * título é curto. A base sobe para o par de cima: o vídeo começa pelo menos
 * RESPIRO_TITULO_VIDEO abaixo da tinta. Sem geometria (v1) ou sem a base, a
 * geometria recebida volta como está.
 */
export function geometriaComTituloBase(
  geometria: LayoutV2 | null,
  tituloBase: number | null | undefined
): LayoutV2 | null {
  if (!geometria || tituloBase == null || !Number.isFinite(tituloBase)) return geometria;
  return computeLayoutV2({
    largura: geometria.fonte.largura,
    altura: geometria.fonte.altura,
    tituloBase: 2 * Math.ceil(tituloBase / 2),
  });
}

/** Uma linha de legenda já posicionada. */
export interface LinhaDaLegendaV2 {
  texto: string;
  /** y da linha de base (o drawtext recebe y = linhaDeBase − ascent). */
  linhaDeBase: number;
  /** Caixa com o respiro, pela medida da fonte (a desenhada nunca é maior). */
  caixa: { x0: number; y0: number; x1: number; y1: number };
}

/** Uma tela de legenda v2: o tamanho da fonte e as linhas posicionadas. */
export interface TelaDaLegendaV2 {
  fontSize: number;
  linhas: LinhaDaLegendaV2[];
}

/**
 * PURA — posiciona as linhas de UMA tela de legenda na faixa da geometria. A
 * fonte encolhe só se uma linha não couber na largura útil (caixa alta larga);
 * o bloco encosta no topo da faixa ("abaixo") ou na base ("sobre"). Bloco
 * maior que a faixa (mais linhas que o previsto) encosta na base: nunca passa
 * de y=1440.
 */
export function telaDaLegendaV2(
  linhas: readonly string[],
  legenda: LegendaV2
): TelaDaLegendaV2 {
  const larguraUtil = legenda.direita - legenda.esquerda - 2 * legenda.pad;
  const fontSize = fonteQueCabe(linhas, legenda.fontSize, larguraUtil);
  const acima = tintaAcima(fontSize);
  const abaixo = tintaAbaixo(fontSize);
  const passo = passoDaLinha(fontSize, legenda.pad);
  const n = linhas.length;
  const cabe = n * passo <= legenda.base - legenda.topo;
  const primeira =
    legenda.ancora === "topo" && cabe
      ? legenda.topo + legenda.pad + acima
      : legenda.base - legenda.pad - abaixo - (n - 1) * passo;
  const centro = (legenda.esquerda + legenda.direita) / 2;
  return {
    fontSize,
    linhas: linhas.map((texto, i) => {
      const linhaDeBase = primeira + i * passo;
      const largura = larguraDoTexto(texto, fontSize);
      const x0 = Math.max(legenda.esquerda + legenda.pad, centro - largura / 2);
      return {
        texto,
        linhaDeBase,
        caixa: {
          x0: x0 - legenda.pad,
          y0: linhaDeBase - acima - legenda.pad,
          x1: x0 + largura + legenda.pad,
          y1: linhaDeBase + abaixo + legenda.pad,
        },
      };
    }),
  };
}

/**
 * A geometria v2 para o clipe baixado, ou null = geometria v1 (o vídeo de
 * hoje). null quando: flag TWEET_REEL_LAYOUT em v1 (o default — a sonda nem
 * roda), conta que não é a do dono, ou sonda sem largura/altura (sem medida não
 * há como posicionar a legenda abaixo do vídeo: a montagem sai no v1). NUNCA
 * lança. `sondar` é injetável para teste.
 */
export async function geometriaDoTweetReel(
  videoPath: string,
  opcoes: { dono: boolean; sondar?: (arquivo: string) => Promise<MediaProbe> }
): Promise<LayoutV2 | null> {
  if (!opcoes.dono || tweetReelLayout() !== "v2") return null;
  try {
    const tamanho = displaySize(await (opcoes.sondar ?? probeMedia)(videoPath));
    if (!tamanho) {
      console.warn(
        "[tweet-reel-layout] fase 14 (3a): a sonda não trouxe largura e altura do clipe — o reel sai na geometria v1"
      );
      return null;
    }
    const geometria = computeLayoutV2({ largura: tamanho.width, altura: tamanho.height });
    console.info(
      `[tweet-reel-layout] fase 14 (3a): geometria v2 — clipe ${tamanho.width}x${tamanho.height}, vídeo ${geometria.video.largura}x${geometria.video.altura} em y=${geometria.video.y}, legenda ${geometria.legenda.modo} do vídeo (${geometria.legenda.topo}–${geometria.legenda.base})`
    );
    return geometria;
  } catch (err) {
    console.warn(
      `[tweet-reel-layout] fase 14 (3a): geometria v2 indisponível — o reel sai na geometria v1 (${
        err instanceof Error ? err.message : String(err)
      })`
    );
    return null;
  }
}
