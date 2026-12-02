/**
 * tweet-reel-keyframes.ts — Fase 14 (2c): QUADROS-CHAVE do clipe do radar.
 *
 * A conferência visual (reviewRadarClip, em src/generation/visual-qa.ts) não
 * assiste ao vídeo: julga quadros. Este módulo tira até 8 quadros do clipe
 * FONTE — o MP4 que a montagem do tweet-reel acabou de baixar — antes de
 * qualquer passo caro (overlay, ffmpeg da montagem, upload). É nesses quadros
 * que o juiz vê se o vídeo é uma tela de texto em inglês, um anúncio de empresa
 * ou gente falando, e a montagem deixa de publicar o que não se entende.
 *
 * COMO: um ffmpeg só, decodificando apenas os keyframes (`-skip_frame nokey`).
 * O X grava um keyframe a cada ~3 s, então um clipe de 1 min custa ~20 quadros
 * decodificados em vez de 1.800. O filtro `select` fica com o 1º keyframe, o
 * seguinte (a abertura é o gancho do reel, e o keyframe de t=0 costuma ser o
 * fade preto) e depois um a cada `passo` segundos; `showinfo` informa o tempo
 * de cada um; `scale` reduz para caber em 768 px sem ampliar.
 *
 * REDE DE SEGURANÇA: se esse passe devolver menos de 3 quadros (fonte com
 * keyframes raros, decodificador que não aceita as opções, ffmpeg antigo), um
 * 2º passe busca os quadros por tempo (`-ss t -i … -frames:v 1`) — o mesmo
 * comando que o reel-frames.ts já roda em produção, só com a redução e um teto
 * de tempo.
 *
 * FILOSOFIA DE FALHA (a do reel-frames): NUNCA lança. Sem quadro nenhum a
 * lista volta vazia e quem chamou decide — ver destinoDoClipeConferido em
 * src/generation/visual-qa.ts. Todo processo tem teto de tempo: a montagem roda
 * em large-1x e um ffmpeg travado custaria até o maxDuration da task.
 *
 * buildKeyframeArgs, buildSeekFrameArgs, keyframeStepSeconds e
 * parseShowinfoTimes são PURAS (testadas sem ffmpeg).
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { probeMedia, type MediaProbe } from "./media-probe.js";
import { frameTimestamps } from "./reel-frames.js";
import { reviewRadarClipDetailed, type RadarClipOutcome } from "../generation/visual-qa.js";

const execFileAsync = promisify(execFile);

/** Máximo de quadros por clipe (o juiz recebe todos numa chamada só). */
export const KEYFRAME_MAX = 8;
/** Lado maior de cada quadro, em px. Fonte menor que isso não é ampliada. */
export const KEYFRAME_SIDE = 768;
/** Com menos quadros que isto no passe dos keyframes, entra o passe por tempo. */
export const KEYFRAME_MIN_OK = 3;
/** Passo usado quando a sonda não soube dizer a duração do clipe. */
export const KEYFRAME_DEFAULT_STEP_SECONDS = 6;

/**
 * Tetos de tempo. Medido em 01/12/2026 nos 18 clipes do backtest (fontes de 6
 * a 177 MB, de 13 s a 2 min 46 s, até 4K), numa máquina de 2 núcleos, mais
 * lenta que a large-1x: sonda + passe dos keyframes levaram de 0,4 a 2,8 s, e
 * o 2º passe não foi preciso em nenhum. 15 s cobrem uma fonte muito mais
 * pesada; o passe por tempo roda um ffmpeg por quadro (8 s cada) e para de
 * pedir quadros quando o total da extração passa de 30 s.
 */
export const KEYFRAME_PASS_TIMEOUT_MS = 15_000;
export const KEYFRAME_SEEK_TIMEOUT_MS = 8_000;
export const KEYFRAME_TOTAL_BUDGET_MS = 30_000;

/** Um quadro do clipe, pronto para o juiz. */
export interface ClipKeyframe {
  /**
   * Instante do quadro no clipe, em segundos. null só quando o ffmpeg não
   * informou o tempo (o quadro vale para o juiz; quem precisa do instante —
   * a abertura no resultado, item 3c — não usa este quadro).
   */
  timeSeconds: number | null;
  /** JPEG de até 768 px no lado maior. */
  jpeg: Buffer;
}

/** O que a extração devolve. */
export interface ClipKeyframes {
  /** Em ordem de tempo; vazia quando nenhum quadro saiu. */
  frames: ClipKeyframe[];
  /** A sonda do clipe (duração, tamanho, rotação, faixa de áudio). */
  sonda: MediaProbe;
  /** De onde os quadros vieram. */
  modo: "keyframes" | "por-tempo" | "nenhum";
  /** Tempo gasto na extração (sonda incluída), em ms. */
  ms: number;
}

function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/** Redução para caber num quadrado de KEYFRAME_SIDE px, sem ampliar e com lados pares. */
function scaleFilter(side: number): string {
  return (
    `scale=w='min(${side},iw)':h='min(${side},ih)':` +
    "force_original_aspect_ratio=decrease:force_divisible_by=2"
  );
}

/** Número com até 3 casas, sem notação científica (vai para o filtro e para o -ss). */
function sec(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/**
 * PURA — o trecho do clipe que vira reel: a duração limitada ao teto do reel
 * (o que passa do teto é cortado na montagem; o juiz não precisa ver). null
 * quando a sonda não soube a duração.
 */
export function keyframeSpanSeconds(
  durationSeconds: number | null | undefined,
  maxSeconds: number
): number | null {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds)) return null;
  if (durationSeconds <= 0) return null;
  return Number.isFinite(maxSeconds) && maxSeconds > 0
    ? Math.min(durationSeconds, maxSeconds)
    : durationSeconds;
}

/**
 * PURA — de quantos em quantos segundos pegar um keyframe. O 1º e o 2º entram
 * sempre (a abertura); os outros `max − 2` se espalham pelo resto, por isso a
 * divisão por `max − 1`. Sem duração conhecida vale o passo padrão.
 */
export function keyframeStepSeconds(
  spanSeconds: number | null,
  max: number = KEYFRAME_MAX
): number {
  if (spanSeconds === null || !Number.isFinite(spanSeconds) || spanSeconds <= 0) {
    return KEYFRAME_DEFAULT_STEP_SECONDS;
  }
  return spanSeconds / Math.max(1, max - 1);
}

/**
 * PURA — argumentos do passe dos keyframes (um ffmpeg, até `max` JPEGs
 * numerados a partir de 01 em `outPattern`).
 *
 * O `select` deixa passar: o 1º quadro; todo quadro a `stepSeconds` ou mais do
 * último escolhido; e, logo depois da abertura (último escolhido antes de
 * 0,5 s), o primeiro quadro a pelo menos 2 s dele — no X, o keyframe de 3 s.
 * Sem essa 3ª regra a abertura seria só o quadro de t=0, que em vídeo editado
 * costuma ser preto. Com decodificador que ignora o `-skip_frame` a conta
 * continua valendo (os quadros saem espaçados pelo tempo; só fica mais lento).
 */
export function buildKeyframeArgs(opts: {
  src: string;
  outPattern: string;
  stepSeconds: number;
  /** Teto do reel: o que passa disso nem é lido. */
  maxSeconds: number;
  max?: number;
  side?: number;
}): string[] {
  const max = opts.max ?? KEYFRAME_MAX;
  const step = sec(Math.max(0.1, opts.stepSeconds));
  const abertura = sec(Math.min(2, Math.max(0.1, opts.stepSeconds)));
  const select =
    "select='isnan(prev_selected_t)" +
    `+gte(t-prev_selected_t\\,${step})` +
    `+lt(prev_selected_t\\,0.5)*gte(t-prev_selected_t\\,${abertura})'`;
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-skip_frame",
    "nokey",
    "-t",
    sec(opts.maxSeconds),
    "-i",
    opts.src,
    "-an",
    "-sn",
    "-dn",
    "-vf",
    `${select},showinfo,${scaleFilter(opts.side ?? KEYFRAME_SIDE)}`,
    // Sem isto o muxer de imagens repete o 1º quadro para "preencher" o tempo
    // entre os escolhidos e os 8 arquivos sairiam iguais.
    "-fps_mode",
    "vfr",
    "-frames:v",
    String(max),
    "-q:v",
    "5",
    opts.outPattern,
  ];
}

/**
 * PURA — argumentos do passe por tempo: UM quadro no instante pedido. É o
 * comando do reel-frames.ts (`-ss` antes do `-i`), com a redução.
 */
export function buildSeekFrameArgs(opts: {
  src: string;
  atSeconds: number;
  out: string;
  side?: number;
}): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-ss",
    sec(Math.max(0, opts.atSeconds)),
    "-i",
    opts.src,
    "-an",
    "-sn",
    "-dn",
    "-frames:v",
    "1",
    "-vf",
    scaleFilter(opts.side ?? KEYFRAME_SIDE),
    "-q:v",
    "5",
    opts.out,
  ];
}

/**
 * PURA — tempos (em segundos) que o filtro `showinfo` escreveu no stderr do
 * ffmpeg, na ordem dos quadros. Cada quadro que passa pelo filtro gera uma
 * linha com `pts_time:<segundos>`; linha sem esse campo (a de configuração do
 * filtro, o resto do log) é ignorada.
 */
export function parseShowinfoTimes(stderr: string): number[] {
  const tempos: number[] = [];
  for (const linha of (stderr ?? "").split(/\r?\n/)) {
    if (!linha.includes("showinfo")) continue;
    const m = /\bpts_time:\s*(-?\d+(?:\.\d+)?)/.exec(linha);
    if (!m) continue;
    const t = Number(m[1]);
    if (Number.isFinite(t)) tempos.push(Math.max(0, t));
  }
  return tempos;
}

/** Quem roda o ffmpeg (binário + argumentos + teto → stderr). Injetável para teste. */
export type RodarFfmpeg = (
  bin: string,
  args: string[],
  opcoes: { timeoutMs: number }
) => Promise<{ stderr: string }>;

/** O processo de verdade: teto de tempo e de saída. */
const rodarFfmpeg: RodarFfmpeg = async (bin, args, opcoes) => {
  const { stderr } = await execFileAsync(bin, args, {
    timeout: opcoes.timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  return { stderr: String(stderr ?? "") };
};

/** Lê um JPEG gravado pelo ffmpeg; null se não existe ou veio vazio. */
async function lerQuadro(arquivo: string): Promise<Buffer | null> {
  try {
    const buf = await fs.readFile(arquivo);
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

/** Mensagem curta de erro para o log (o stderr do ffmpeg pode ter milhares de linhas). */
function curto(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 160);
}

/** Passe dos keyframes. [] em qualquer falha (o motivo vai para o log). */
async function passeDosKeyframes(
  rodar: RodarFfmpeg,
  src: string,
  dir: string,
  stepSeconds: number,
  maxSeconds: number
): Promise<ClipKeyframe[]> {
  try {
    const { stderr } = await rodar(
      ffmpegBin(),
      buildKeyframeArgs({
        src,
        outPattern: path.join(dir, "k_%02d.jpg"),
        stepSeconds,
        maxSeconds,
      }),
      { timeoutMs: KEYFRAME_PASS_TIMEOUT_MS }
    );
    const tempos = parseShowinfoTimes(stderr);
    const frames: ClipKeyframe[] = [];
    for (let i = 0; i < KEYFRAME_MAX; i++) {
      const jpeg = await lerQuadro(path.join(dir, `k_${String(i + 1).padStart(2, "0")}.jpg`));
      // O ffmpeg numera sem pular: o primeiro arquivo ausente é o fim da lista.
      if (!jpeg) break;
      frames.push({ timeSeconds: tempos[i] ?? null, jpeg });
    }
    return frames;
  } catch (err) {
    console.warn(
      `[tweet-reel-keyframes] fase 14 (2c): o passe dos keyframes falhou (${curto(err)}) — tentando quadro a quadro, por tempo`
    );
    return [];
  }
}

/**
 * Passe por tempo: um ffmpeg por quadro. Quadro que falha é pulado; passado o
 * orçamento total, para de pedir (o juiz trabalha com o que houver).
 */
async function passePorTempo(
  rodar: RodarFfmpeg,
  src: string,
  dir: string,
  spanSeconds: number | null,
  prazo: number
): Promise<ClipKeyframe[]> {
  const tempos =
    spanSeconds !== null
      ? frameTimestamps(spanSeconds * 1000, KEYFRAME_MAX)
      : Array.from({ length: KEYFRAME_MAX }, (_, i) => 1 + i * KEYFRAME_DEFAULT_STEP_SECONDS);
  const frames: ClipKeyframe[] = [];
  for (let i = 0; i < tempos.length; i++) {
    if (Date.now() >= prazo) break;
    const out = path.join(dir, `t_${String(i + 1).padStart(2, "0")}.jpg`);
    try {
      await rodar(ffmpegBin(), buildSeekFrameArgs({ src, atSeconds: tempos[i], out }), {
        timeoutMs: KEYFRAME_SEEK_TIMEOUT_MS,
      });
    } catch {
      continue;
    }
    const jpeg = await lerQuadro(out);
    if (jpeg) frames.push({ timeSeconds: Math.round(tempos[i] * 1000) / 1000, jpeg });
  }
  return frames;
}

/**
 * Tira até KEYFRAME_MAX quadros do clipe fonte. NUNCA lança: sem ffmpeg, com
 * arquivo ilegível ou com o tempo esgotado, `frames` volta vazia.
 *
 * `maxSeconds` é o teto do reel (maxSeconds() do tweet-reel-builder): o que
 * passa dele é cortado na montagem e não é amostrado. `sondar` e `rodar` são
 * injetáveis para teste.
 */
export async function extractClipKeyframes(params: {
  videoPath: string;
  jobId: string;
  maxSeconds: number;
  sondar?: typeof probeMedia;
  rodar?: RodarFfmpeg;
}): Promise<ClipKeyframes> {
  const inicio = Date.now();
  const sondar = params.sondar ?? probeMedia;
  const rodar = params.rodar ?? rodarFfmpeg;
  let sonda: MediaProbe = {
    durationSeconds: null,
    width: null,
    height: null,
    rotation: 0,
    audio: "erro",
  };
  let dir: string | null = null;
  try {
    try {
      sonda = await sondar(params.videoPath);
    } catch {
      // A sonda de verdade nunca lança; uma injetada pode. Sem duração, os
      // quadros saem pelo passo padrão.
    }
    const span = keyframeSpanSeconds(sonda.durationSeconds, params.maxSeconds);
    dir = await fs.mkdtemp(path.join(os.tmpdir(), `tweetreel-kf-${params.jobId}-`));

    let frames = await passeDosKeyframes(
      rodar,
      params.videoPath,
      dir,
      keyframeStepSeconds(span),
      params.maxSeconds
    );
    let modo: ClipKeyframes["modo"] = frames.length > 0 ? "keyframes" : "nenhum";
    if (frames.length < KEYFRAME_MIN_OK) {
      const porTempo = await passePorTempo(
        rodar,
        params.videoPath,
        dir,
        span,
        inicio + KEYFRAME_TOTAL_BUDGET_MS
      );
      if (porTempo.length > frames.length) {
        frames = porTempo;
        modo = "por-tempo";
      }
    }
    const ms = Date.now() - inicio;
    if (frames.length > 0) {
      console.info(
        `[tweet-reel-keyframes] fase 14 (2c): ${frames.length} quadros (${modo}) em ${ms} ms`
      );
    } else {
      console.warn(
        `[tweet-reel-keyframes] fase 14 (2c): nenhum quadro saiu do clipe (${ms} ms) — conferência visual sem imagem`
      );
    }
    return { frames, sonda, modo, ms };
  } catch (err) {
    console.warn(
      `[tweet-reel-keyframes] fase 14 (2c): extração de quadros indisponível (${curto(err)})`
    );
    return { frames: [], sonda, modo: "nenhum", ms: Date.now() - inicio };
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Fase 14 (2c) — ponta a ponta: clipe → quadros → juiz → o que a conferência
 * concluiu (RadarClipOutcome). NUNCA lança.
 *
 * É o que a montagem do tweet-reel dispara logo depois do download, em paralelo
 * com a preparação da legenda, e o que o backtest de scripts/ roda nos reels já
 * publicados — as duas pontas passam pelo mesmo código.
 *
 * Fala e legenda: como a conferência corre em paralelo com a legenda, na hora
 * da chamada só se sabe a resposta quando o reel NÃO vai ter áudio — o clipe
 * não tem faixa de áudio nem há faixa separada (o DASH do Reddit). Aí o juiz é
 * avisado de que não há fala nem legenda; nos outros casos não recebe a linha.
 *
 * `umaTentativa` (revisão do 2c) vai até o juiz: UMA requisição ao modelo da
 * conferência, sem reserva e sem a escada de sobrecarga do item 2a. A montagem
 * liga com a flag em "shadow" (o resultado só vai para o log) e o backtest
 * sempre; com a flag em "on" vale a escada.
 *
 * `extrair` e `julgar` são injetáveis para teste.
 */
export async function conferirClipeDoRadar(params: {
  videoPath: string;
  /** O áudio do reel vem de um arquivo separado (o vídeo baixado não tem faixa). */
  temAudioSeparado?: boolean;
  jobId: string;
  /** Teto do reel (maxSeconds() do tweet-reel-builder). */
  maxSeconds: number;
  /** Texto do post original — dado de terceiros (ver buildRadarClipPrompt). */
  titulo: string | null | undefined;
  /** Uma requisição só ao juiz, sem reserva nem escada (ausente = escada). */
  umaTentativa?: boolean;
  extrair?: typeof extractClipKeyframes;
  julgar?: typeof reviewRadarClipDetailed;
}): Promise<RadarClipOutcome> {
  const extrair = params.extrair ?? extractClipKeyframes;
  const julgar = params.julgar ?? reviewRadarClipDetailed;

  let quadros: ClipKeyframes;
  try {
    quadros = await extrair({
      videoPath: params.videoPath,
      jobId: params.jobId,
      maxSeconds: params.maxSeconds,
    });
  } catch (err) {
    console.warn(
      `[tweet-reel-keyframes] fase 14 (2c): extração de quadros indisponível (${curto(err)})`
    );
    return { kind: "sem-quadros" };
  }
  if (quadros.frames.length === 0) return { kind: "sem-quadros" };

  try {
    const semAudio = quadros.sonda.audio === "nao" && !params.temAudioSeparado;
    const { review, motivo } = await julgar(
      quadros.frames,
      {
        titulo: params.titulo,
        temFala: semAudio ? false : null,
        temLegenda: semAudio ? false : null,
      },
      { umaTentativa: params.umaTentativa === true }
    );
    if (!review) {
      // A chamada falhou (API ou cota do dia) → passageiro. O Gemini respondeu
      // sem veredito → repete igual.
      if (motivo === "erro-api" || motivo === "sem-cota") {
        return { kind: "juiz-indisponivel", causa: motivo };
      }
      return { kind: motivo === "sem-quadros" ? "sem-quadros" : "sem-veredito" };
    }
    const indice = review.quadro_do_resultado;
    return {
      kind: "conferido",
      review,
      resultadoEmSegundos: indice === null ? null : quadros.frames[indice]?.timeSeconds ?? null,
    };
  } catch (err) {
    console.warn(
      `[tweet-reel-keyframes] fase 14 (2c): o juiz da conferência visual falhou (${curto(err)})`
    );
    return { kind: "juiz-indisponivel", causa: "erro-api" };
  }
}
