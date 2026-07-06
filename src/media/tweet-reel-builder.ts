/**
 * tweet-reel-builder.ts — MONTADOR do "reel modo tweet" (M-111).
 *
 * Régua real dos 2 exemplos analisados (referencias/dossies/ig-DaWB0Hcho9X e
 * ig-DaaRInPBTqI): canvas PRETO 1080x1920; um clipe de terceiro LETTERBOXED
 * (largura total, centralizado verticalmente na metade de baixo) com o ÁUDIO
 * ORIGINAL preservado; por cima, o overlay PNG TRANSPARENTE (card de tweet +
 * frase PT-BR) que o generate_image.py (modo tweet_overlay) renderizou.
 *
 * O v.redd.it do Reddit entrega VÍDEO e ÁUDIO em faixas DASH SEPARADAS — por
 * isso `audioPath` é opcional: quando presente, o áudio vem dele (mux); quando
 * ausente, usamos o áudio embutido no próprio vídeo (YouTube/mp4 direto). Se o
 * vídeo não tiver faixa de áudio nenhuma, o reel sai MUDO (nunca quebra) — o
 * ffmpeg é montado com um ramo sem áudio nesse caso.
 *
 * Contrato: devolve o Buffer do MP4 (H.264/AAC, yuv420p, 1080x1920). LANÇA em
 * qualquer falha (ffmpeg ausente, clipe corrompido) — o caller (assemble-tweet-
 * reel) decide o fallback (marca o candidato 'failed', nunca derruba o cron).
 *
 * Espelha os padrões do anim-reel-builder: ffmpegBin() por env, maxBuffer
 * generoso, dir temp isolado com cleanup no finally.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execFileAsync = promisify(execFile);

const W = 1080;
const H = 1920;
/**
 * Teto de duração do reel (M-111): corte LIMPO em 60s. O Reels do IG aceita bem
 * mais, mas conteúdo de terceiro recontextualizado deve ser curto e direto — e o
 * corte protege o maxDuration da task.
 */
const MAX_SECONDS = 60;

function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || "ffprobe";
}

export interface BuildTweetReelParams {
  /** Clipe de terceiro (mp4 já baixado localmente). */
  videoPath: string;
  /**
   * Faixa de ÁUDIO separada (DASH do v.redd.it), já baixada. Opcional: ausente →
   * usa o áudio embutido no próprio `videoPath` (ou fica mudo se não houver).
   */
  audioPath?: string | null;
  /** Overlay PNG RGBA TRANSPARENTE 1080x1920 (card de tweet + frase). */
  overlayPng: Buffer;
  /** Id do job (nome do dir temp). */
  jobId: string;
}

/**
 * Descobre se um arquivo de mídia tem faixa de áudio (via ffprobe). Best-effort:
 * em qualquer falha do probe assume que NÃO tem (o ramo mudo é sempre seguro).
 */
async function hasAudioStream(filePath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin(),
      [
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Monta o reel modo tweet e devolve o Buffer do MP4. LANÇA em qualquer falha.
 */
export async function buildTweetReel(
  params: BuildTweetReelParams
): Promise<Buffer> {
  const { videoPath, audioPath, overlayPng, jobId } = params;

  if (!overlayPng || overlayPng.length === 0) {
    throw new Error("tweet-reel: overlay PNG vazio");
  }

  const dir = path.join(os.tmpdir(), `tweetreel-${jobId}`);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });

  try {
    const overlayPath = path.join(dir, "overlay.png");
    await fs.writeFile(overlayPath, overlayPng);
    const out = path.join(dir, "tweet_reel.mp4");

    // Fonte do áudio: faixa DASH separada (reddit) se fornecida; senão o áudio
    // embutido no próprio clipe; senão nada (reel mudo — nunca quebra).
    const separateAudio = !!audioPath && audioPath.length > 0;
    const hasEmbeddedAudio = separateAudio
      ? false
      : await hasAudioStream(videoPath);
    const hasAnyAudio = separateAudio || hasEmbeddedAudio;

    // ── Cadeia de vídeo ────────────────────────────────────────────────────
    // 1) canvas PRETO 1080x1920 (color source, com a MESMA duração do clipe);
    // 2) o clipe escalado à LARGURA TOTAL (scale=1080:-2 mantém proporção, -2 =
    //    múltiplo de 2 exigido pelo yuv420p) e sobreposto CENTRALIZADO na
    //    vertical (letterbox — barras pretas em cima/baixo);
    // 3) o overlay PNG transparente por cima de tudo (card + frase).
    // setpts do vídeo fica INTACTO (não acelera/atrasa o clipe).
    const args: string[] = [
      "-y",
      // input 0: canvas preto (loopa; -shortest corta na menor entrada real)
      "-f",
      "lavfi",
      "-i",
      `color=c=black:s=${W}x${H}:r=30`,
      // input 1: o clipe (vídeo + talvez áudio embutido)
      "-i",
      videoPath,
      // input 2: overlay PNG
      "-i",
      overlayPath,
    ];
    // input 3 (opcional): faixa de áudio DASH separada
    if (separateAudio) {
      args.push("-i", audioPath!);
    }

    // filter_complex:
    //   [1:v] escala p/ largura total (altura par) → [clip]
    //   [0:v][clip] overlay letterboxed na METADE DE BAIXO → [bg]
    //   [bg][2:v] overlay do PNG (card+frase) por cima → [v]
    //
    // POSIÇÃO do clipe (régua dos 2 exemplos): o card+frase ocupam o terço
    // superior; o clipe entra ABAIXO disso, centralizado no espaço restante. Por
    // isso o clipe é centralizado na região [TOP_RESERVED, H] — nunca sobe pro
    // texto (queixa clássica: a frase encostando no vídeo). `H` e `h` são as
    // alturas do CANVAS e do clipe já escalado (expressões do ffmpeg overlay);
    // TOP_RESERVED reserva o terço superior pro overlay.
    const TOP_RESERVED = Math.round(H * 0.4); // ~768px — fim do terço do texto
    // y = TOP_RESERVED + metade do espaço livre abaixo dele, com piso em
    // TOP_RESERVED (clipe alto demais nunca invade o texto).
    const yExpr = `max(${TOP_RESERVED}\\,${TOP_RESERVED}+((${H}-${TOP_RESERVED})-h)/2)`;
    const vfilter =
      `[1:v]scale=${W}:-2:flags=lanczos[clip];` +
      `[0:v][clip]overlay=x=0:y='${yExpr}':shortest=1[bg];` +
      `[bg][2:v]overlay=x=0:y=0[v]`;

    if (hasAnyAudio) {
      // loudnorm no áudio (-14 LUFS/-1 dBTP): sai no MESMO volume competitivo do
      // Reels e sobrevive à recompressão do IG. A faixa vem do input DASH
      // separado (3:a) OU do áudio embutido no clipe (1:a).
      const aIn = separateAudio ? "[3:a]" : "[1:a]";
      const filter = `${vfilter};${aIn}loudnorm=I=-14:TP=-1:LRA=11[aout]`;
      args.push(
        "-filter_complex",
        filter,
        "-map",
        "[v]",
        "-map",
        "[aout]",
        "-c:a",
        "aac",
        "-b:a",
        "192k"
      );
    } else {
      // Sem áudio nenhum: reel MUDO (nunca quebra por falta de faixa).
      args.push("-filter_complex", vfilter, "-map", "[v]");
    }

    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      // corte LIMPO no teto de duração (protege o maxDuration da task)
      "-t",
      String(MAX_SECONDS),
      // -shortest: o canvas preto (lavfi) é infinito → termina junto do clipe
      "-shortest",
      out
    );

    await execFileAsync(ffmpegBin(), args, { maxBuffer: 256 * 1024 * 1024 });

    const buffer = await fs.readFile(out);
    if (buffer.length < 10_000) {
      throw new Error(
        `tweet-reel: MP4 suspeitosamente pequeno (${buffer.length}b)`
      );
    }
    return buffer;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
