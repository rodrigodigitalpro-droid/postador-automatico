/**
 * tweet-reel-subtitles.ts — M-235: LEGENDA PT-BR QUEIMADA no tweet-reel.
 *
 * Texto na tela do que é FALADO no clipe do X (sem narração — decisão do dono).
 * A tradução vem de UMA chamada Gemini (src/generation/tweet-reel-transcript.ts);
 * aqui fica o resto, quase tudo PURO e testável:
 *   • wrapSubtitleLines / splitSubtitleScreens / segmentsToCues — quebra em
 *     linhas de ≤ 34 caracteres e no máximo 2 linhas por tela (texto maior vira
 *     telas consecutivas, com as palavras repartidas por igual e o tempo
 *     dividido pela proporção de caracteres);
 *   • subtitleLayout — posição dentro da ÁREA SEGURA do Reels 1080x1920
 *     (nada acima de y=230 nem abaixo de y=1440; 230 px livres à direita para
 *     os botões do Instagram), sempre abaixo do card/frase do topo;
 *   • buildSubtitleDrawtext — filtros drawtext do ffmpeg (o MESMO mecanismo e a
 *     MESMA fonte Inter-Bold das legendas do video-builder), com escape próprio;
 *   • prepareTweetReelSubtitles — extrai o áudio, chama o Gemini, devolve o
 *     VEREDITO (telas / sem fala / falhou). NUNCA lança.
 *
 * M-240 — "falhou" não é mais "sai sem legenda": vídeo com fala em inglês e
 * sem legenda não se entende (queixa do fundador, 24/11/2026; o reel da OpenAI
 * de 2min46s foi ao ar assim). Uma 2ª tentativa após uma pausa (a cota por
 * minuto do Gemini é disputada pelos 3 reels montados juntos às 06:02) e, se
 * ainda falhar, o assemble-tweet-reel devolve o candidato à fila sem publicar.
 *
 * Fase 14 (2b) — quem dizia se o clipe tinha fala era só o Gemini. Agora um
 * detector LOCAL (Silero VAD, src/python/detect_speech.py) mede a fala no
 * próprio áudio e a matriz do speech-check.ts decide: fala medida + "sem fala"
 * do Gemini → refaz com os trechos e, persistindo, "falhou"; faixa de áudio
 * que não extrai → "falhou" (antes virava "sem fala"); música medida + Gemini
 * fora do ar → segue sem legenda (antes ficava segurado). Detector indisponível
 * ou flag TWEET_REEL_SPEECH_CHECK=off → exatamente o M-240.
 *
 * Fase 14 (2b, revisão) — os dois "falhou" novos (fala medida que o Gemini não
 * legenda; faixa que não extrai) dão o MESMO resultado a cada rodada. Devolver o
 * candidato à fila, como na falha passageira do M-240, fazia o picker escolher
 * o mesmo candidato para sempre. destinoDaLegendaQueFalhou separa os casos: a
 * falha passageira volta à fila; a que se repete encerra o candidato com o
 * motivo (fila automática) ou monta o reel pendente com um aviso (clique manual
 * do /radar, que antes do 2b já montava).
 *
 * Fase 14 (3a) — com a geometria v2 (TWEET_REEL_LAYOUT=v2, tweet-reel-layout.ts)
 * a legenda sai abaixo do vídeo, em 58 px e até 24 caracteres por linha: o
 * teto da geometria chega ao splitSubtitleScreens (segmentsToCues e
 * prepareTweetReelSubtitles recebem `maxChars`) e o buildSubtitleDrawtext
 * recebe a faixa dela. Sem a geometria, tudo sai como antes, byte a byte.
 *
 * Flag TWEET_REEL_SUBTITLES (default ON desde 2026-11-22, amostra aprovada pelo dono; =off desliga).
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { envFlag } from "../config/env.js";
import {
  transcreverFalaDoClipe,
  type SubtitleSegment,
  type TranscricaoOpcoes,
  type TranscricaoResultado,
} from "../generation/tweet-reel-transcript.js";
import { probeMedia } from "./media-probe.js";
import {
  classifySpeech,
  decideSubtitleVerdict,
  formatSpeechMeasure,
  parseSpeechDetectorOutput,
  resolveAudioExtraction,
  speechIntervalsForPrompt,
  type SpeechClass,
  type SpeechMeasure,
} from "./speech-check.js";
import { telaDaLegendaV2, type LegendaV2 } from "./tweet-reel-layout.js";

const execFileAsync = promisify(execFile);

/** M-235 — liga a legenda do áudio no tweet-reel. Default ON (dono aprovou a amostra em 2026-11-22). */
export function tweetReelSubtitlesEnabled(): boolean {
  return envFlag("TWEET_REEL_SUBTITLES", true);
}

/**
 * M-240 — legenda OBRIGATÓRIA quando há fala: se a transcrição falhar, o reel
 * não é publicado (o candidato volta à fila). Default ON; =off volta ao
 * comportamento do M-235 (falha → reel sem legenda).
 */
export function tweetReelSubtitlesRequired(): boolean {
  return envFlag("TWEET_REEL_SUBTITLES_REQUIRED", true);
}

/**
 * Fase 14 (2b) — o detector de fala LOCAL confere a legenda. Default ON; =off
 * devolve exatamente o comportamento do M-240 (só o Gemini diz se há fala; o
 * ffmpeg da extração é o de antes e nem sonda nem detector são chamados).
 */
export function tweetReelSpeechCheckEnabled(): boolean {
  return envFlag("TWEET_REEL_SPEECH_CHECK", true);
}

/** Fase 14 (2b) — o que o detector de fala local concluiu sobre o clipe. */
export interface LegendaFala {
  classe: Exclude<SpeechClass, "indeterminado">;
  /** A medida do detector; null quando o clipe não tem faixa de áudio. */
  medida: SpeechMeasure | null;
}

/**
 * Fase 14 (2b) — por que a legenda falhou, quando NÃO foi a transcrição:
 *   • "extracao"         — a faixa de áudio existe e o ffmpeg não a extraiu;
 *   • "fala-sem-legenda" — o detector mediu fala e o Gemini insistiu em "sem fala".
 * Ausente = a transcrição falhou (API, cota, resposta fora do contrato), como
 * no M-240.
 */
export type LegendaFalhaCausa = "extracao" | "fala-sem-legenda";

/**
 * M-240 — veredito da legenda para a montagem.
 *
 * Fase 14 (2b) — `fala` só aparece quando o detector local chegou a uma
 * conclusão (flag TWEET_REEL_SPEECH_CHECK ligada e medida disponível); ausente =
 * indeterminado. É dele que a conferência visual e a abertura no resultado
 * (itens 2c e 3c) tiram "tem fala?" e os trechos de fala. O que a montagem faz
 * com cada "falhou" está em destinoDaLegendaQueFalhou: sem `causa` o candidato
 * volta à fila (é nesse caminho, e só nele, que a montagem conta
 * legend_failures — item 1c, só na conta do dono); com `causa` ele não volta.
 *
 * Revisão da integração das Etapas 1 e 2 — `semCota`: a ÚLTIMA tentativa de
 * transcrição falhou por falta da cota do DIA do Gemini (a marca de
 * transcreverFalaDoClipe). O candidato volta à fila do mesmo jeito, mas a
 * montagem NÃO conta a falha: a cota não é defeito do candidato.
 */
export type LegendaVeredito = (
  | { kind: "legendas"; cues: SubtitleCue[] }
  | { kind: "sem-fala" }
  | { kind: "falhou"; motivo: string; causa?: LegendaFalhaCausa; semCota?: true }
) & { fala?: LegendaFala };

/**
 * M-240 — PURA: a montagem deve ser SEGURADA (não publicar)? Só quando a
 * legenda é obrigatória e a transcrição falhou. "Sem fala" (música, demo muda)
 * segue sem legenda — não há o que traduzir.
 */
export function deveSegurarSemLegenda(
  veredito: LegendaVeredito,
  obrigatoria: boolean = tweetReelSubtitlesRequired()
): boolean {
  return obrigatoria && veredito.kind === "falhou";
}

/**
 * Fase 14 (2b, revisão) — o que a montagem faz com o candidato depois do
 * veredito da legenda:
 *   • "seguir"           — nada a segurar (legendas prontas, "sem fala", ou a
 *     legenda não é obrigatória);
 *   • "devolver"         — a transcrição falhou (API, cota, resposta fora do
 *     contrato). É passageiro: o candidato volta à fila e outra rodada tenta de
 *     novo (M-240). `semCota` (revisão da integração das Etapas 1 e 2): a falha
 *     foi a cota do DIA do Gemini — a montagem devolve sem contar a falha;
 *   • "encerrar"         — a falha tem `causa` e se repete igual a cada rodada.
 *     Na fila AUTOMÁTICA o candidato vira 'failed' com o motivo, que o card do
 *     /radar mostra;
 *   • "montar-com-aviso" — a mesma falha no clique MANUAL do /radar: o reel é
 *     montado sem legenda e entra 'pending', com o aviso para o humano decidir.
 */
export type LegendaFalhaDestino =
  | { acao: "seguir" }
  | { acao: "devolver"; motivo: string; semCota?: true }
  | { acao: "encerrar"; causa: LegendaFalhaCausa; motivo: string }
  | { acao: "montar-com-aviso"; causa: LegendaFalhaCausa; aviso: string };

/** Abertura do motivo e do aviso, por causa (o `motivo` do veredito vem em seguida). */
const FALHA_DE_LEGENDA_EM_PALAVRAS: Record<LegendaFalhaCausa, string> = {
  "fala-sem-legenda": "A legenda em português não saiu",
  extracao: "O áudio do vídeo não pôde ser lido",
};

/**
 * Fase 14 (2b, revisão) — PURA: destino do candidato quando a legenda falha.
 *
 * O defeito que isto fecha: os dois "falhou" que o detector de fala trouxe
 * ("fala-sem-legenda" e "extracao") não dependem do Gemini estar no ar — a
 * rodada seguinte mede a mesma fala, ouve o mesmo "sem fala" e falha igual. A
 * montagem tratava todo "falhou" como a falha passageira do M-240 e devolvia o
 * candidato a 'new', sem motivo; o picker não guarda memória de tentativa e o
 * escolhia de novo em toda rodada (download + overlay + até 3 chamadas Gemini a
 * cada vez), com o slot do dia sem post. No clique manual do /radar o card
 * voltava mudo em ~1 min, para sempre — antes do 2b esse clique montava o reel
 * pendente (o "sem fala" do Gemini valia).
 *
 * `manual` = montagem pedida pelo painel (payload sem requestedStatus). Nela a
 * publicação nasce 'pending' e o humano decide com o aviso na mão; na fila
 * automática, vídeo com fala e sem legenda não vai ao ar (diretriz do
 * fundador), então o candidato é encerrado.
 */
export function destinoDaLegendaQueFalhou(
  veredito: LegendaVeredito,
  opts: { manual: boolean; obrigatoria?: boolean }
): LegendaFalhaDestino {
  if (veredito.kind !== "falhou" || !deveSegurarSemLegenda(veredito, opts.obrigatoria)) {
    return { acao: "seguir" };
  }
  const { causa, motivo } = veredito;
  if (!causa) {
    // Revisão da integração das Etapas 1 e 2 — a marca da cota do dia segue
    // para a montagem (ela não conta essa falha).
    return veredito.semCota ? { acao: "devolver", motivo, semCota: true } : { acao: "devolver", motivo };
  }
  const abertura = `${FALHA_DE_LEGENDA_EM_PALAVRAS[causa]}: ${motivo}.`;
  if (opts.manual) {
    return {
      acao: "montar-com-aviso",
      causa,
      aviso:
        `[Editor de montagem] ${abertura} O reel foi montado SEM legenda. Assista à prévia ` +
        "antes de aprovar — se a fala fizer falta para entender o vídeo, descarte.",
    };
  }
  return {
    acao: "encerrar",
    causa,
    motivo:
      `${abertura} Por isso o reel não vai ao ar sozinho. Para usar mesmo assim, cole o ` +
      "link de novo no radar e monte pelo botão: o reel entra na fila de aprovação com um aviso.",
  };
}

/** Uma "tela" de legenda: até 2 linhas visíveis entre start e end (segundos). */
export interface SubtitleCue {
  start: number;
  end: number;
  lines: string[];
}

/**
 * Máximo de caracteres por linha. A régua clássica de legenda é 42, mas na
 * faixa livre do Reels (790 px entre a margem e os botões) 42 caracteres
 * forçam fonte ~32 px — pequena demais no celular (amostra local do M-235).
 * 34 mantém a fonte em ≥ 40 px.
 */
export const SUBTITLE_MAX_LINE_CHARS = 34;
/** Máximo de linhas por tela. */
export const SUBTITLE_MAX_LINES = 2;

// ── Área segura (1080x1920) ────────────────────────────────────────────────
export const SAFE_TOP = 230;
export const SAFE_BOTTOM = 1440;
/** Margem esquerda (sem botões, só respiro da borda). */
export const SAFE_LEFT = 60;
/** 230 px livres à direita para a coluna de botões do Instagram. */
export const SAFE_RIGHT = 1080 - 230;
/**
 * O card de tweet + frase ocupam o terço superior (TOP_RESERVED do builder,
 * 40% de 1920). A legenda nunca sobe acima disso.
 */
export const CARD_BOTTOM = Math.round(1920 * 0.4);

/** Respiro da caixa semitransparente em volta do texto (boxborderw). */
const BOX_PAD = 14;
const BASE_FONT_SIZE = 44;
const MIN_FONT_SIZE = 28;
/**
 * Largura média de glyph da Inter-Bold em caixa mista, medida com Pillow
 * (~0,50 em); 0,56 dá folga para palavras largas sem invadir os botões.
 */
const AVG_CHAR_EM = 0.56;
/** Respiro entre a última linha e o limite inferior da área segura. */
const BOTTOM_MARGIN = 8;

/**
 * PURA — quebra o texto em linhas de no máximo `maxChars` (por palavra;
 * palavra maior que a linha é partida). Devolve TODAS as linhas — quem reparte
 * em telas de 2 é o splitSubtitleScreens.
 */
export function wrapSubtitleLines(
  text: string,
  maxChars: number = SUBTITLE_MAX_LINE_CHARS
): string[] {
  const words = (text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (let w of words) {
    while (w.length > maxChars) {
      if (cur) {
        lines.push(cur);
        cur = "";
      }
      lines.push(w.slice(0, maxChars));
      w = w.slice(maxChars);
    }
    if (!w) continue;
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * PURA — reparte uma tela de 2 linhas pelo ponto que deixa as linhas o mais
 * parecidas possível (amostra do M-235: a quebra gulosa deixava "números."
 * sozinho na 2ª linha). Nunca passa do teto de caracteres.
 */
export function balanceTwoLines(
  lines: readonly string[],
  maxChars: number = SUBTITLE_MAX_LINE_CHARS
): string[] {
  const words = lines.join(" ").split(" ").filter(Boolean);
  let best: string[] = [...lines];
  let bestMax = Math.max(...lines.map((l) => l.length));
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(" ");
    const b = words.slice(k).join(" ");
    const m = Math.max(a.length, b.length);
    if (a.length <= maxChars && b.length <= maxChars && m < bestMax) {
      best = [a, b];
      bestMax = m;
    }
  }
  return best;
}

/** As linhas de uma tela: 2 linhas são equilibradas (balanceTwoLines). */
function screenLines(lines: string[], maxChars: number): string[] {
  return lines.length === 2 ? balanceTwoLines(lines, maxChars) : lines;
}

/**
 * PURA — o texto de um segmento repartido em telas de até SUBTITLE_MAX_LINES
 * linhas de no máximo `maxChars` (devolve as linhas de cada tela).
 *
 * Texto que cabe numa tela sai como sempre: 1 linha, ou 2 equilibradas. Texto
 * maior vira o MESMO número de telas da quebra gulosa (as linhas de 2 em 2), mas
 * com as palavras repartidas por igual: a menor tela fica com o máximo de
 * caracteres possível (empate: a maior com o mínimo). Revisão do 2d — de 2 em 2,
 * um número ímpar de linhas deixava a última tela com 1 linha, às vezes 1
 * palavra, e o tempo pela proporção de caracteres a fazia piscar: 73 caracteres
 * em 8 s davam 7,2 s para 65 caracteres e 0,8 s para "código." (0,4 s num
 * segmento de 4 s). A reserva da legenda (gemini-3.1-flash-lite) devolve
 * segmentos de até 11 s e acima de 80 caracteres, e o primário passa de 2
 * linhas a partir de ~69 caracteres.
 */
export function splitSubtitleScreens(
  text: string,
  maxChars: number = SUBTITLE_MAX_LINE_CHARS
): string[][] {
  const lines = wrapSubtitleLines(text, maxChars);
  const telas = Math.ceil(lines.length / SUBTITLE_MAX_LINES);
  if (telas <= 1) return lines.length === 0 ? [] : [screenLines(lines, maxChars)];

  // As palavras da quebra gulosa (palavra maior que a linha já veio partida).
  const words = lines.join(" ").split(" ").filter(Boolean);
  const m = words.length;
  const acc = [0];
  for (const w of words) acc.push(acc[acc.length - 1] + w.length);
  /** Caracteres das palavras [i, j), com os espaços. */
  const chars = (i: number, j: number) => acc[j] - acc[i] + (j - i - 1);
  const cabe = (i: number, j: number) =>
    chars(i, j) <= SUBTITLE_MAX_LINES * (maxChars + 1) &&
    wrapSubtitleLines(words.slice(i, j).join(" "), maxChars).length <= SUBTITLE_MAX_LINES;

  // melhor[k][j]: as j primeiras palavras em k telas — menor e maior tela, e
  // onde começa a última. A quebra gulosa é uma das partições possíveis, então
  // sempre há resposta e a menor tela nunca fica menor que a dela.
  type Melhor = { min: number; max: number; inicio: number };
  const melhor: (Melhor | null)[][] = Array.from({ length: telas + 1 }, () =>
    new Array<Melhor | null>(m + 1).fill(null)
  );
  melhor[0][0] = { min: Number.POSITIVE_INFINITY, max: 0, inicio: 0 };
  for (let k = 1; k <= telas; k++) {
    for (let j = k; j <= m; j++) {
      for (let i = k - 1; i < j; i++) {
        const antes = melhor[k - 1][i];
        if (!antes || !cabe(i, j)) continue;
        const c = chars(i, j);
        const cand = { min: Math.min(antes.min, c), max: Math.max(antes.max, c), inicio: i };
        const atual = melhor[k][j];
        if (!atual || cand.min > atual.min || (cand.min === atual.min && cand.max < atual.max)) {
          melhor[k][j] = cand;
        }
      }
    }
  }

  const fins: number[] = [];
  for (let k = telas, j = m; k > 0; k--) {
    const passo = melhor[k][j];
    if (!passo) {
      // Inalcançável (a quebra gulosa sempre serve); por garantia, ela mesma.
      const pares: string[][] = [];
      for (let i = 0; i < lines.length; i += SUBTITLE_MAX_LINES) {
        pares.push(screenLines(lines.slice(i, i + SUBTITLE_MAX_LINES), maxChars));
      }
      return pares;
    }
    fins.unshift(j);
    j = passo.inicio;
  }
  let inicio = 0;
  return fins.map((fim) => {
    const tela = screenLines(wrapSubtitleLines(words.slice(inicio, fim).join(" "), maxChars), maxChars);
    inicio = fim;
    return tela;
  });
}

/**
 * PURA — segmentos do Gemini → telas de legenda.
 *
 * Cada segmento vira 1+ telas de até SUBTITLE_MAX_LINES linhas
 * (splitSubtitleScreens, com as palavras repartidas por igual); quando vira
 * mais de uma, o tempo é repartido pela proporção de caracteres (a fala de
 * texto maior dura mais). Telas que começam depois de `maxSeconds` (o reel foi
 * cortado no teto) somem; a que atravessa o teto é encurtada.
 *
 * Fase 14 (3a) — `maxChars` é o teto de caracteres por linha: o da geometria
 * v2 (24); ausente, o de sempre (SUBTITLE_MAX_LINE_CHARS).
 */
export function segmentsToCues(
  segments: readonly SubtitleSegment[],
  maxSeconds: number = Number.POSITIVE_INFINITY,
  maxChars: number = SUBTITLE_MAX_LINE_CHARS
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (const seg of segments) {
    const groups = splitSubtitleScreens(seg.text, maxChars);
    if (groups.length === 0 || !(seg.end > seg.start)) continue;
    const total = groups.reduce((n, g) => n + g.join(" ").length, 0) || 1;
    const dur = seg.end - seg.start;
    let t = seg.start;
    groups.forEach((g, i) => {
      const end =
        i === groups.length - 1 ? seg.end : t + (dur * g.join(" ").length) / total;
      cues.push({ start: t, end, lines: g });
      t = end;
    });
  }
  return cues
    .filter((c) => c.start < maxSeconds)
    .map((c) => ({ ...c, end: Math.min(c.end, maxSeconds) }))
    .filter((c) => c.end > c.start);
}

/** Posição/tamanho calculados de uma tela de legenda. */
export interface SubtitleLayout {
  fontSize: number;
  /** y (topo do texto) de cada linha, na ordem. */
  lineY: number[];
  /** Limite inferior estimado da caixa da última linha. */
  bottom: number;
  /** Limites horizontais da área onde o texto é centralizado. */
  left: number;
  right: number;
  /** Largura estimada da linha mais longa (com a caixa). */
  estimatedWidth: number;
}

/**
 * PURA — tamanho de fonte e y das linhas de uma tela. A fonte encolhe (até
 * MIN_FONT_SIZE) quando a linha mais longa não caberia entre SAFE_LEFT e
 * SAFE_RIGHT; o bloco é ancorado no limite inferior da área segura (y=1440).
 */
export function subtitleLayout(lines: readonly string[]): SubtitleLayout {
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const usable = SAFE_RIGHT - SAFE_LEFT - 2 * BOX_PAD;
  const fit = Math.floor(usable / (longest * AVG_CHAR_EM));
  const fontSize = Math.max(MIN_FONT_SIZE, Math.min(BASE_FONT_SIZE, fit));
  const lineH = Math.ceil(fontSize * 1.25);
  const step = lineH + 2 * BOX_PAD; // caixas quase encostadas = um bloco só
  const n = lines.length;
  const lastTop = SAFE_BOTTOM - BOTTOM_MARGIN - BOX_PAD - lineH;
  const lineY = lines.map((_, i) => lastTop - (n - 1 - i) * step);
  return {
    fontSize,
    lineY,
    bottom: lastTop + lineH + BOX_PAD,
    left: SAFE_LEFT,
    right: SAFE_RIGHT,
    estimatedWidth: Math.ceil(longest * AVG_CHAR_EM * fontSize) + 2 * BOX_PAD,
  };
}

/**
 * PURA — escapa o texto para `text='...'` do drawtext dentro do filter_complex.
 *
 * Dois níveis de parse do ffmpeg: o filtergraph tira as aspas simples (o que
 * está dentro fica literal) e o parser de opções do filtro trata `\` como
 * escape. Por isso `:` e `,` viram `\:` e `\,` (padrão do escapeDrawtext do
 * video-builder). Aspa simples NÃO tem escape válido dentro de aspas no
 * filtergraph (o `\'` do video-builder fecha a citação) — vira o apóstrofo
 * tipográfico ’, que ainda fica mais bonito na tela. Barra invertida não existe
 * em fala e sai. `%` é seguro porque o filtro usa expansion=none. Acentos
 * passam intactos (UTF-8; a Inter-Bold tem os glyphs).
 */
export function escapeSubtitleText(text: string): string {
  return text
    .replace(/\\/g, "")
    .replace(/'/g, "’")
    .replace(/[\r\n]+/g, " ")
    .replace(/:/g, "\\:")
    .replace(/,/g, "\\,");
}

/** Número com até 3 casas, sem notação científica (vai para o enable). */
function sec(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/**
 * PURA — filtros drawtext (separados por vírgula) das telas de legenda; "" se
 * não houver tela. Texto branco sobre caixa preta semitransparente, uma caixa
 * por linha, centralizado na área entre SAFE_LEFT e SAFE_RIGHT.
 *
 * Fase 14 (3a) — com `legendaV2` (a faixa da geometria v2), cada tela é
 * posicionada pelo telaDaLegendaV2: 58 px, caixa a 80% e a LINHA DE BASE fixa
 * (y = base − ascent; no v1 o y é o topo da tinta, e a linha sobe ou desce
 * conforme as letras da tela). Sem ela, o filtro é o de sempre.
 */
export function buildSubtitleDrawtext(
  cues: readonly SubtitleCue[],
  fontClause: string,
  legendaV2?: LegendaV2 | null
): string {
  if (legendaV2) return buildSubtitleDrawtextV2(cues, fontClause, legendaV2);
  const filters: string[] = [];
  const center = SAFE_LEFT + SAFE_RIGHT;
  for (const cue of cues) {
    const layout = subtitleLayout(cue.lines);
    cue.lines.forEach((line, i) => {
      filters.push(
        `drawtext=${fontClause}text='${escapeSubtitleText(line)}':expansion=none:` +
          `fontsize=${layout.fontSize}:fontcolor=white:` +
          `box=1:boxcolor=black@0.62:boxborderw=${BOX_PAD}:` +
          `x='max(${SAFE_LEFT + BOX_PAD}\\,(${center}-text_w)/2)':y=${layout.lineY[i]}:` +
          `enable='between(t\\,${sec(cue.start)}\\,${sec(cue.end)})'`
      );
    });
  }
  return filters.join(",");
}

/**
 * Fase 14 (3a) — os drawtext da geometria v2. Centraliza na largura útil da
 * faixa (de `esquerda` a `direita`, não no canvas inteiro: a direita é dos
 * botões do Instagram) e nunca começa antes da margem.
 */
function buildSubtitleDrawtextV2(
  cues: readonly SubtitleCue[],
  fontClause: string,
  legenda: LegendaV2
): string {
  const filters: string[] = [];
  const dobroDoCentro = legenda.esquerda + legenda.direita;
  for (const cue of cues) {
    const tela = telaDaLegendaV2(cue.lines, legenda);
    for (const linha of tela.linhas) {
      filters.push(
        `drawtext=${fontClause}text='${escapeSubtitleText(linha.texto)}':expansion=none:` +
          `fontsize=${tela.fontSize}:fontcolor=white:` +
          `box=1:boxcolor=${legenda.caixa}:boxborderw=${legenda.pad}:` +
          `x='max(${legenda.esquerda + legenda.pad}\\,(${dobroDoCentro}-text_w)/2)':` +
          `y=${linha.linhaDeBase}-ascent:` +
          `enable='between(t\\,${sec(cue.start)}\\,${sec(cue.end)})'`
      );
    }
  }
  return filters.join(",");
}

/**
 * PURA (fase 14, 2b) — argumentos do ffmpeg da extração, separados do I/O para
 * serem testáveis. Sem `pcmPath` é EXATAMENTE o comando de antes (uma saída
 * FLAC). Com `pcmPath`, o MESMO ffmpeg grava uma 2ª saída em PCM cru (s16le,
 * mono, 16 kHz) para o detector de fala — uma decodificação só, duas saídas, e
 * o mesmo corte no teto do reel (o detector mede o que o Gemini ouve).
 */
export function buildTranscriptionAudioArgs(opts: {
  src: string;
  maxSeconds: number;
  flacPath: string;
  pcmPath?: string | null;
}): string[] {
  const args = [
    "-y",
    "-i",
    opts.src,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-t",
    String(opts.maxSeconds),
    "-c:a",
    "flac",
    opts.flacPath,
  ];
  if (opts.pcmPath) {
    args.push(
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-t",
      String(opts.maxSeconds),
      "-c:a",
      "pcm_s16le",
      "-f",
      "s16le",
      opts.pcmPath
    );
  }
  return args;
}

/**
 * Extrai o áudio do clipe (faixa DASH separada, se houver) em FLAC mono 16kHz
 * — o formato mais leve que o Gemini aceita sem perda, e o encoder FLAC vem em
 * qualquer build do ffmpeg. Corta no teto de duração do reel. null em falha
 * (sem faixa de áudio, ffmpeg ausente) — nunca lança.
 *
 * Fase 14 (2b) — `pcmPath` (opcional) pede a 2ª saída em PCM para o detector
 * de fala. O arquivo é de quem chamou (que o apaga); em falha ele não fica
 * para trás. Sem `pcmPath`, nada muda.
 */
export async function extractTranscriptionAudio(params: {
  videoPath: string;
  audioPath?: string | null;
  maxSeconds: number;
  jobId: string;
  pcmPath?: string | null;
}): Promise<Buffer | null> {
  const src = params.audioPath || params.videoPath;
  const out = path.join(os.tmpdir(), `tweetreel-sub-${params.jobId}.flac`);
  try {
    await execFileAsync(
      process.env.FFMPEG_PATH || "ffmpeg",
      buildTranscriptionAudioArgs({
        src,
        maxSeconds: params.maxSeconds,
        flacPath: out,
        pcmPath: params.pcmPath,
      }),
      { maxBuffer: 64 * 1024 * 1024 }
    );
    const buf = await fs.readFile(out);
    return buf.length > 0 ? buf : null;
  } catch {
    if (params.pcmPath) await fs.rm(params.pcmPath, { force: true }).catch(() => {});
    return null;
  } finally {
    await fs.rm(out, { force: true }).catch(() => {});
  }
}

/** Fase 14 (2b) — script do detector, relativo à raiz do projeto (como os outros scripts Python). */
const DETECT_SPEECH_SCRIPT = "./src/python/detect_speech.py";

/**
 * Fase 14 (2b) — teto do detector. Medido (processo Python inteiro): 1,5 a
 * 2,9 s para 83 s de áudio e 3,6 s para 300 s, o teto do reel. 45 s cobrem com
 * folga uma máquina bem mais lenta; passou disso, o detector é dado como
 * indisponível e a legenda segue a regra do M-240.
 */
export const SPEECH_DETECT_TIMEOUT_MS = 45_000;

/** Fase 14 (2b) — quem roda o processo do detector (binário + argumentos → stdout). */
export type RodarDetector = (bin: string, args: string[]) => Promise<{ stdout: string }>;

/** O processo de verdade: Python com teto de tempo e de saída. */
const rodarProcessoDoDetector: RodarDetector = (bin, args) =>
  execFileAsync(bin, args, {
    timeout: SPEECH_DETECT_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });

/**
 * Fase 14 (2b) — roda o detector de fala local (Silero VAD) sobre o PCM
 * extraído. NUNCA lança: PCM ausente ou vazio, Python ou onnxruntime
 * indisponíveis, tempo esgotado ou saída fora do contrato → null
 * ("indeterminado": a legenda segue a regra do M-240), com o motivo no log.
 *
 * execFile direto, e não o python.runScript dos vizinhos: o runScript do SDK só
 * funciona dentro de uma task (fora dela o span do tracer é um objeto vazio e
 * o setAttribute lança), e assim o MESMO código roda na task e no harness
 * local. O binário é o que o SDK usa — PYTHON_BIN_PATH, que a pythonExtension
 * define no container. `rodar` é injetável para teste.
 */
export async function detectSpeech(
  pcmPath: string,
  rodar: RodarDetector = rodarProcessoDoDetector
): Promise<SpeechMeasure | null> {
  try {
    const { size } = await fs.stat(pcmPath);
    if (size === 0) throw new Error("PCM vazio");
    const { stdout } = await rodar(process.env.PYTHON_BIN_PATH || "python", [
      DETECT_SPEECH_SCRIPT,
      JSON.stringify({ pcm_path: pcmPath }),
    ]);
    const saida = parseSpeechDetectorOutput(stdout);
    if (!saida.ok) throw new Error(saida.erro);
    return saida.medida;
  } catch (err) {
    console.warn(
      `[tweet-reel-subtitles] fase 14 (2b): detector de fala indisponível — a legenda segue a regra do M-240 (${(err instanceof
      Error
        ? err.message
        : String(err)
      ).slice(0, 300)})`
    );
    return null;
  }
}

/** Pausa padrão antes da 2ª tentativa: passa a janela de cota por minuto do Gemini. */
export const SUBTITLE_RETRY_DELAY_MS = 20_000;

/** Uma tentativa de transcrição, já com as telas de legenda calculadas. */
type RespostaDaLegenda =
  | { kind: "legendas"; cues: SubtitleCue[] }
  | { kind: "sem-fala" }
  | { kind: "falhou"; motivo: string; semCota?: true };

/**
 * Resposta do Gemini → resposta da legenda. Regra do M-240: segmentos que não
 * viram nenhuma tela (tudo depois do corte do reel) contam como "sem fala".
 * `maxChars` ausente = o teto de sempre (fase 14, 3a).
 */
function paraResposta(
  r: TranscricaoResultado,
  maxSeconds: number,
  maxChars?: number
): RespostaDaLegenda {
  if (r.kind === "falhou") {
    return r.semCota
      ? { kind: "falhou", motivo: r.motivo, semCota: true }
      : { kind: "falhou", motivo: r.motivo };
  }
  if (r.kind === "sem-fala") return { kind: "sem-fala" };
  const cues = segmentsToCues(r.segments, maxSeconds, maxChars);
  return cues.length > 0 ? { kind: "legendas", cues } : { kind: "sem-fala" };
}

/** Anexa ao veredito o que o detector concluiu (nada, se ele não concluiu). */
function comFala(
  veredito: LegendaVeredito,
  classe: SpeechClass,
  medida: SpeechMeasure | null
): LegendaVeredito {
  return classe === "indeterminado" ? veredito : { ...veredito, fala: { classe, medida } };
}

/** Roda o detector e cronometra. NUNCA rejeita (detector injetado pode lançar). */
async function medirFala(
  detectar: typeof detectSpeech,
  pcmPath: string
): Promise<{ medida: SpeechMeasure | null; ms: number }> {
  const inicio = Date.now();
  try {
    return { medida: await detectar(pcmPath), ms: Date.now() - inicio };
  } catch {
    return { medida: null, ms: Date.now() - inicio };
  }
}

/**
 * M-235/M-240 — ponta a ponta: áudio → Gemini → telas de legenda.
 * NUNCA lança. Tenta 2 vezes (pausa entre elas) antes de concluir "falhou".
 *
 * Fase 14 (2b) — com a flag TWEET_REEL_SPEECH_CHECK ligada, o detector de fala
 * local confere o que o Gemini diz; quem decide cada passo é a matriz PURA
 * decideSubtitleVerdict (speech-check.ts). O detector roda EM PARALELO com a
 * 1ª transcrição (ela acontece em qualquer classe), então não acrescenta tempo
 * à montagem. Flag desligada, detector indisponível ou clipe "duvidoso" → a
 * sequência de chamadas, pausas e avisos é a do M-240.
 *
 * `transcrever`, `dormir`, `extrair`, `sondar` e `detectar` são injetáveis para
 * teste.
 *
 * Fase 14 (3a) — `maxLineChars` é o teto de caracteres por linha da geometria
 * v2 (legenda.maxChars, 24); ausente, as telas saem como antes (34).
 */
export async function prepareTweetReelSubtitles(params: {
  videoPath: string;
  audioPath?: string | null;
  maxSeconds: number;
  jobId: string;
  maxLineChars?: number;
  transcrever?: (
    audio: Buffer,
    mime: string,
    opcoes?: TranscricaoOpcoes
  ) => Promise<TranscricaoResultado>;
  dormir?: (ms: number) => Promise<void>;
  extrair?: typeof extractTranscriptionAudio;
  sondar?: typeof probeMedia;
  detectar?: typeof detectSpeech;
}): Promise<LegendaVeredito> {
  const transcrever = params.transcrever ?? transcreverFalaDoClipe;
  const dormir = params.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const extrair = params.extrair ?? extractTranscriptionAudio;
  const sondar = params.sondar ?? probeMedia;
  const detectar = params.detectar ?? detectSpeech;
  // Flag desligada → sem PCM: a extração é a de antes e nem a sonda nem o
  // detector são chamados (comportamento do M-240, byte a byte).
  const pcmPath = tweetReelSpeechCheckEnabled()
    ? path.join(os.tmpdir(), `tweetreel-vad-${params.jobId}.pcm`)
    : null;
  let medindo: ReturnType<typeof medirFala> | null = null;
  try {
    const audio = await extrair(pcmPath ? { ...params, pcmPath } : params);
    if (!audio) {
      // "Não extraiu" tinha um significado só ("sem fala"). A sonda separa o
      // clipe SEM faixa de áudio (nada a legendar) do clipe COM faixa que o
      // ffmpeg não conseguiu ler — esse pode ter fala e não vai ao ar calado.
      const faixa = pcmPath
        ? await sondar(params.audioPath || params.videoPath).then(
            (sonda) => sonda.audio,
            () => "erro" as const
          )
        : null;
      const passo = decideSubtitleVerdict({
        extracao: resolveAudioExtraction(false, faixa),
        classe: "indeterminado",
        respostas: [],
      });
      if (passo.acao === "concluir" && passo.veredito === "falhou") {
        return {
          kind: "falhou",
          causa: "extracao",
          motivo:
            "o clipe tem faixa de áudio, mas a extração falhou (ffmpeg) — não dá para saber se há fala",
        };
      }
      console.info(
        "[tweet-reel-subtitles] M-235: clipe sem áudio extraível — sem fala, sem legenda"
      );
      return comFala(
        { kind: "sem-fala" },
        classifySpeech({ audio: faixa ?? "erro", medida: null }),
        null
      );
    }

    medindo = pcmPath ? medirFala(detectar, pcmPath) : null;
    let classe: SpeechClass = "indeterminado";
    let medida: SpeechMeasure | null = null;
    const respostas: RespostaDaLegenda[] = [];
    for (;;) {
      if (medindo && respostas.length === 1) {
        // A 1ª transcrição voltou: agora a classe do detector entra na conta.
        const medicao = await medindo;
        medida = medicao.medida;
        classe = classifySpeech({ audio: "sim", medida });
        if (medida) {
          console.info(
            `[tweet-reel-subtitles] fase 14 (2b): detector de fala — ${classe}: ${formatSpeechMeasure(
              medida
            )} (medido em ${medicao.ms} ms)`
          );
        }
      }
      const ultima = respostas[respostas.length - 1];
      const motivoDaUltima = ultima?.kind === "falhou" ? ultima.motivo : "";
      const passo = decideSubtitleVerdict({
        extracao: "ok",
        classe,
        respostas: respostas.map((r) => r.kind),
      });

      if (passo.acao === "concluir") {
        if (passo.veredito === "legendas" && ultima?.kind === "legendas") {
          return comFala({ kind: "legendas", cues: ultima.cues }, classe, medida);
        }
        if (passo.veredito === "sem-fala") {
          if (passo.causa === "detector-sem-fala") {
            console.warn(
              `[tweet-reel-subtitles] fase 14 (2b): a transcrição falhou (${motivoDaUltima}), mas o detector local não ouviu fala — segue sem legenda`
            );
          }
          return comFala({ kind: "sem-fala" }, classe, medida);
        }
        if (passo.causa === "fala-sem-legenda") {
          return comFala(
            {
              kind: "falhou",
              causa: "fala-sem-legenda",
              motivo: `o detector de fala local mediu ${
                medida ? formatSpeechMeasure(medida) : "fala"
              } e a transcrição respondeu "sem fala" nas duas tentativas`,
            },
            classe,
            medida
          );
        }
        return comFala(
          {
            kind: "falhou",
            motivo: ultima?.kind === "falhou" ? ultima.motivo : "legenda indisponível",
            // Revisão da integração das Etapas 1 e 2 — a última tentativa
            // esbarrou na cota do DIA: a montagem devolve sem contar a falha.
            ...(ultima?.kind === "falhou" && ultima.semCota ? { semCota: true as const } : {}),
          },
          classe,
          medida
        );
      }

      if (passo.aposPausa) {
        console.warn(
          respostas.length === 1
            ? `[tweet-reel-subtitles] M-240: 1ª tentativa de legenda falhou (${motivoDaUltima}) — tentando de novo`
            : `[tweet-reel-subtitles] fase 14 (2b): a nova tentativa de legenda falhou (${motivoDaUltima}) — tentando de novo`
        );
        await dormir(SUBTITLE_RETRY_DELAY_MS);
      }
      let r: TranscricaoResultado;
      if (passo.comTrechos) {
        if (ultima?.kind === "sem-fala") {
          console.warn(
            '[tweet-reel-subtitles] fase 14 (2b): o detector mediu fala e a transcrição respondeu "sem fala" — refazendo com os trechos de fala no prompt'
          );
        }
        r = await transcrever(audio, "audio/flac", {
          trechosDeFala: speechIntervalsForPrompt(medida?.segments ?? []),
        });
      } else {
        r = await transcrever(audio, "audio/flac");
      }
      respostas.push(paraResposta(r, params.maxSeconds, params.maxLineChars));
    }
  } catch (err) {
    return {
      kind: "falhou",
      motivo: `legenda indisponível — ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (pcmPath) {
      // O PCM só some depois que o detector terminou de ler.
      if (medindo) await medindo;
      await fs.rm(pcmPath, { force: true }).catch(() => {});
    }
  }
}
