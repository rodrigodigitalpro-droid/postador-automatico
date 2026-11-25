/**
 * tweet-reel-subtitles.ts — M-235: LEGENDA PT-BR QUEIMADA no tweet-reel.
 *
 * Texto na tela do que é FALADO no clipe do X (sem narração — decisão do dono).
 * A tradução vem de UMA chamada Gemini (src/generation/tweet-reel-transcript.ts);
 * aqui fica o resto, quase tudo PURO e testável:
 *   • wrapSubtitleLines / segmentsToCues — quebra em linhas de ≤ 34 caracteres
 *     e no máximo 2 linhas por tela (texto maior vira telas consecutivas, com o
 *     tempo dividido pela proporção de caracteres);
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
  type TranscricaoResultado,
} from "../generation/tweet-reel-transcript.js";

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

/** M-240 — veredito da legenda para a montagem. */
export type LegendaVeredito =
  | { kind: "legendas"; cues: SubtitleCue[] }
  | { kind: "sem-fala" }
  | { kind: "falhou"; motivo: string };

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
 * palavra maior que a linha é partida). Devolve TODAS as linhas — quem agrupa
 * em telas de 2 é o segmentsToCues.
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

/**
 * PURA — segmentos do Gemini → telas de legenda.
 *
 * Cada segmento vira 1+ telas de até SUBTITLE_MAX_LINES linhas; quando vira
 * mais de uma, o tempo é repartido pela proporção de caracteres (a fala de
 * texto maior dura mais). Telas que começam depois de `maxSeconds` (o reel foi
 * cortado no teto) somem; a que atravessa o teto é encurtada.
 */
export function segmentsToCues(
  segments: readonly SubtitleSegment[],
  maxSeconds: number = Number.POSITIVE_INFINITY
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (const seg of segments) {
    const lines = wrapSubtitleLines(seg.text);
    if (lines.length === 0 || !(seg.end > seg.start)) continue;
    const groups: string[][] = [];
    for (let i = 0; i < lines.length; i += SUBTITLE_MAX_LINES) {
      const g = lines.slice(i, i + SUBTITLE_MAX_LINES);
      groups.push(g.length === 2 ? balanceTwoLines(g) : g);
    }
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
 */
export function buildSubtitleDrawtext(
  cues: readonly SubtitleCue[],
  fontClause: string
): string {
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
 * Extrai o áudio do clipe (faixa DASH separada, se houver) em FLAC mono 16kHz
 * — o formato mais leve que o Gemini aceita sem perda, e o encoder FLAC vem em
 * qualquer build do ffmpeg. Corta no teto de duração do reel. null em falha
 * (sem faixa de áudio, ffmpeg ausente) — nunca lança.
 */
export async function extractTranscriptionAudio(params: {
  videoPath: string;
  audioPath?: string | null;
  maxSeconds: number;
  jobId: string;
}): Promise<Buffer | null> {
  const src = params.audioPath || params.videoPath;
  const out = path.join(os.tmpdir(), `tweetreel-sub-${params.jobId}.flac`);
  try {
    await execFileAsync(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-y",
        "-i",
        src,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-t",
        String(params.maxSeconds),
        "-c:a",
        "flac",
        out,
      ],
      { maxBuffer: 64 * 1024 * 1024 }
    );
    const buf = await fs.readFile(out);
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  } finally {
    await fs.rm(out, { force: true }).catch(() => {});
  }
}

/** Pausa padrão antes da 2ª tentativa: passa a janela de cota por minuto do Gemini. */
export const SUBTITLE_RETRY_DELAY_MS = 20_000;

/**
 * M-235/M-240 — ponta a ponta: áudio → Gemini → telas de legenda.
 * NUNCA lança. Tenta 2 vezes (pausa entre elas) antes de concluir "falhou".
 * `transcrever` e `dormir` são injetáveis para teste.
 */
export async function prepareTweetReelSubtitles(params: {
  videoPath: string;
  audioPath?: string | null;
  maxSeconds: number;
  jobId: string;
  transcrever?: (audio: Buffer, mime: string) => Promise<TranscricaoResultado>;
  dormir?: (ms: number) => Promise<void>;
  extrair?: typeof extractTranscriptionAudio;
}): Promise<LegendaVeredito> {
  const transcrever = params.transcrever ?? transcreverFalaDoClipe;
  const dormir = params.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const extrair = params.extrair ?? extractTranscriptionAudio;
  try {
    const audio = await extrair(params);
    if (!audio) {
      console.info(
        "[tweet-reel-subtitles] M-235: clipe sem áudio extraível — sem fala, sem legenda"
      );
      return { kind: "sem-fala" };
    }
    let r = await transcrever(audio, "audio/flac");
    if (r.kind === "falhou") {
      console.warn(
        `[tweet-reel-subtitles] M-240: 1ª tentativa de legenda falhou (${r.motivo}) — tentando de novo`
      );
      await dormir(SUBTITLE_RETRY_DELAY_MS);
      r = await transcrever(audio, "audio/flac");
    }
    if (r.kind === "falhou") return r;
    if (r.kind === "sem-fala") return r;
    const cues = segmentsToCues(r.segments, params.maxSeconds);
    return cues.length > 0 ? { kind: "legendas", cues } : { kind: "sem-fala" };
  } catch (err) {
    return {
      kind: "falhou",
      motivo: `legenda indisponível — ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
