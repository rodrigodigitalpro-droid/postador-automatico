import ffmpegLib from "fluent-ffmpeg";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import type { NarrationSegment } from "./tts-generator.js";

// Configurar FFMPEG_PATH se disponivel (injetado pela extension em prod)
if (process.env.FFMPEG_PATH) {
  ffmpegLib.setFfmpegPath(process.env.FFMPEG_PATH);
}
if (process.env.FFPROBE_PATH) {
  ffmpegLib.setFfprobePath(process.env.FFPROBE_PATH);
}

const MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100MB
const MAX_DURATION_MS = 90_000;
const MIN_DURATION_MS = 5_000;

export interface VideoBuilderParams {
  /** Buffers PNG dos slides (1080x1080 ou 1080x1920) */
  slideBuffers: Buffer[];
  /** Segmentos de narracao (um por slide) */
  narrationSegments: NarrationSegment[];
  /** Buffer MP3 da musica de fundo (opcional) */
  musicBuffer: Buffer | null;
  /** ID unico para nomes de arquivo temp */
  jobId: string;
  /** M-37 — manchete de abertura (texto grandão 0-3s). Null = sem manchete. */
  headline?: string | null;
}

/**
 * Monta video MP4 9:16 (1080x1920) com slideshow + narracao + musica + legendas.
 *
 * Per D-10: cada slide fica visivel pelo tempo da sua narracao.
 * Per D-11: corte direto entre slides (sem fade).
 * Per D-13: narracao ~80%, musica ~20-30%.
 * Per D-14: legendas centralizadas na parte inferior.
 *
 * Retorna Buffer do MP4 final.
 */
export async function buildVideo(params: VideoBuilderParams): Promise<Buffer> {
  const {
    slideBuffers,
    narrationSegments,
    musicBuffer,
    jobId,
    headline = null,
  } = params;
  const tmpDir = os.tmpdir();

  // Validar duracao total ANTES de gerar (Pitfall 3)
  const totalDuration = narrationSegments.reduce(
    (sum, s) => sum + s.durationMs,
    0
  );
  if (totalDuration < MIN_DURATION_MS) {
    throw new Error(
      `Duracao total (${totalDuration}ms) menor que minimo de 5s`
    );
  }
  if (totalDuration > MAX_DURATION_MS) {
    throw new Error(
      `Duracao total (${totalDuration}ms) excede maximo de 90s`
    );
  }

  // Paths de arquivos temporarios
  const slidePaths: string[] = [];
  const audioPaths: string[] = [];
  const concatPath = path.join(tmpDir, `concat-${jobId}.txt`);
  const narrationPath = path.join(tmpDir, `narration-${jobId}.mp3`);
  const narrationConcatPath = path.join(
    tmpDir,
    `narr-concat-${jobId}.txt`
  );
  const musicPath = musicBuffer
    ? path.join(tmpDir, `music-${jobId}.mp3`)
    : null;
  const mixedAudioPath = path.join(tmpDir, `mixed-${jobId}.aac`);
  const outputPath = path.join(tmpDir, `video-${jobId}.mp4`);

  try {
    // === Fase 1: Gravar slides e audios em disco ===

    for (let i = 0; i < slideBuffers.length; i++) {
      const slidePath = path.join(tmpDir, `slide-${jobId}-${i}.png`);
      await fs.writeFile(slidePath, slideBuffers[i]);
      slidePaths.push(slidePath);
    }

    for (let i = 0; i < narrationSegments.length; i++) {
      const audioPath = path.join(tmpDir, `audio-${jobId}-${i}.mp3`);
      await fs.writeFile(audioPath, narrationSegments[i].audioBuffer);
      audioPaths.push(audioPath);
    }

    if (musicBuffer && musicPath) {
      await fs.writeFile(musicPath, musicBuffer);
    }

    // === Fase 2: Montar concat list para video (imagens) ===
    // Per D-10: cada slide dura o tempo da sua narracao

    let concatContent = "";
    for (let i = 0; i < slidePaths.length; i++) {
      const durationSec = narrationSegments[i].durationMs / 1000;
      concatContent += `file '${slidePaths[i].replace(/\\/g, "/")}'\n`;
      concatContent += `duration ${durationSec}\n`;
    }
    // Repetir ultimo frame para evitar truncacao (Pitfall 2 da RESEARCH)
    concatContent += `file '${slidePaths[slidePaths.length - 1].replace(/\\/g, "/")}'\n`;
    await fs.writeFile(concatPath, concatContent);

    // === Fase 3: Concatenar audios de narracao ===

    let narrConcatContent = "";
    for (const ap of audioPaths) {
      narrConcatContent += `file '${ap.replace(/\\/g, "/")}'\n`;
    }
    await fs.writeFile(narrationConcatPath, narrConcatContent);

    // Concatenar todos os segmentos de narracao em um unico MP3
    await runFfmpeg((cmd) =>
      cmd
        .input(narrationConcatPath)
        .inputOptions(["-f concat", "-safe 0"])
        .audioCodec("copy")
        .output(narrationPath)
    );

    // === Fase 4: Mixar narracao + musica (se disponivel) ===
    // Per D-13: narracao ~80%, musica ~20-30%

    if (musicPath) {
      await runFfmpeg((cmd) =>
        cmd
          .input(narrationPath)
          .input(musicPath)
          .complexFilter([
            "[0:a]volume=0.8[narr]",
            "[1:a]volume=0.25[music]",
            "[narr][music]amix=inputs=2:duration=first:dropout_transition=2[out]",
          ])
          .outputOptions(["-map [out]", "-c:a aac", "-b:a 192k"])
          .output(mixedAudioPath)
      );
    } else {
      // Sem musica — converter narracao para AAC
      await runFfmpeg((cmd) =>
        cmd
          .input(narrationPath)
          .audioCodec("aac")
          .outputOptions(["-b:a 192k"])
          .output(mixedAudioPath)
      );
    }

    // === Fase 5: Montar video final ===
    // Per D-14: legendas animadas palavra-a-palavra (estilo karaoke) via drawtext

    // Construir filtro de legendas animadas (varios drawtext por segmento)
    const drawtextFilters = buildSubtitleFilters(narrationSegments);

    // Filtro de vídeo: scale + pad para 1080x1920 + legendas animadas.
    // IMPORTANTE: passar via .videoFilters() e NÃO embutir "-vf <valor>" em
    // outputOptions — o fluent-ffmpeg quebra strings de outputOptions em espaços,
    // e o texto das legendas contém espaços, corrompendo a lista de argumentos.
    const headlineFilters = buildHeadlineFilters(headline);
    const videoFilter =
      `scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,${drawtextFilters}` +
      (headlineFilters ? `,${headlineFilters}` : "");

    await runFfmpeg((cmd) => {
      const c = cmd
        .input(concatPath)
        .inputOptions(["-f concat", "-safe 0"])
        .input(mixedAudioPath)
        .videoCodec("libx264")
        .videoFilters(videoFilter)
        .outputOptions([
          "-pix_fmt yuv420p",
          "-b:v 4000k",
          "-movflags +faststart",
          "-shortest",
          "-r 30",
        ])
        .audioCodec("copy")
        .output(outputPath);
      return c;
    });

    // === Fase 6: Validar output ===

    const videoBuffer = await fs.readFile(outputPath);

    if (videoBuffer.length > MAX_SIZE_BYTES) {
      throw new Error(
        `Video excede 100MB: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
      );
    }

    return videoBuffer;
  } finally {
    // === Cleanup — SEMPRE executar, mesmo em caso de erro (Pitfall 6) ===
    const allTempFiles = [
      ...slidePaths,
      ...audioPaths,
      concatPath,
      narrationPath,
      narrationConcatPath,
      mixedAudioPath,
      outputPath,
    ];
    if (musicPath) allTempFiles.push(musicPath);

    await Promise.allSettled(
      allTempFiles.map((f) => fs.unlink(f).catch(() => {}))
    );
  }
}

// ============================================================
// MODO B-ROLL (M-01/M-03/M-04 em docs/MELHORIAS.md)
// Reel com CENAS DE VÍDEO reais por segmento de narração, em vez de
// slideshow estático: o salto de "post automatizado" para "produção".
//   - cada segmento = 1 clipe (ou still de fallback) com a duração EXATA
//     da narração (tpad clona o último frame se o clipe for curto —
//     garante sincronia absoluta de legendas e áudio)
//   - fade-in de 0.3s por cena (sem corte seco — M-04)
//   - música com DUCKING (sidechaincompress: a trilha abaixa sozinha
//     quando a narração fala — M-03)
//   - legendas karaokê reutilizadas do slideshow (timeline preservada)
// ============================================================

export interface BrollVideoParams {
  /** 1 entrada por segmento: Buffer MP4 do clipe ou null → usa o still. */
  clipBuffers: (Buffer | null)[];
  /** Stills PNG 1080x1920 (fallback por segmento e fonte do modo misto). */
  slideBuffers: Buffer[];
  narrationSegments: NarrationSegment[];
  musicBuffer: Buffer | null;
  jobId: string;
  /** M-37 — manchete de abertura (texto grandão 0-3s). Null = sem manchete. */
  headline?: string | null;
}

/**
 * Monta reel 9:16 com b-roll + narração + música (ducking) + legendas.
 * Mesmas validações/limites do buildVideo. Retorna Buffer do MP4.
 */
export async function buildBrollVideo(
  params: BrollVideoParams
): Promise<Buffer> {
  const {
    clipBuffers,
    slideBuffers,
    narrationSegments,
    musicBuffer,
    jobId,
    headline = null,
  } = params;
  const tmpDir = os.tmpdir();

  if (
    clipBuffers.length !== narrationSegments.length ||
    slideBuffers.length !== narrationSegments.length
  ) {
    throw new Error(
      `buildBrollVideo: clipes (${clipBuffers.length}) / stills (${slideBuffers.length}) devem casar com segmentos (${narrationSegments.length})`
    );
  }

  const totalDuration = narrationSegments.reduce(
    (sum, s) => sum + s.durationMs,
    0
  );
  if (totalDuration < MIN_DURATION_MS) {
    throw new Error(`Duracao total (${totalDuration}ms) menor que minimo de 5s`);
  }
  if (totalDuration > MAX_DURATION_MS) {
    throw new Error(`Duracao total (${totalDuration}ms) excede maximo de 90s`);
  }

  const segPaths: { path: string; isClip: boolean }[] = [];
  const audioPaths: string[] = [];
  const narrationPath = path.join(tmpDir, `bnarr-${jobId}.mp3`);
  const narrationConcatPath = path.join(tmpDir, `bnarr-concat-${jobId}.txt`);
  const musicPath = musicBuffer
    ? path.join(tmpDir, `bmusic-${jobId}.mp3`)
    : null;
  const mixedAudioPath = path.join(tmpDir, `bmixed-${jobId}.aac`);
  const outputPath = path.join(tmpDir, `breel-${jobId}.mp4`);

  try {
    // === Fase 1: materializar segmentos (clipe ou still) e áudios ===
    for (let i = 0; i < narrationSegments.length; i++) {
      const clip = clipBuffers[i];
      if (clip) {
        const p = path.join(tmpDir, `bclip-${jobId}-${i}.mp4`);
        await fs.writeFile(p, clip);
        segPaths.push({ path: p, isClip: true });
      } else {
        const p = path.join(tmpDir, `bstill-${jobId}-${i}.png`);
        await fs.writeFile(p, slideBuffers[i]);
        segPaths.push({ path: p, isClip: false });
      }
      const ap = path.join(tmpDir, `baudio-${jobId}-${i}.mp3`);
      await fs.writeFile(ap, narrationSegments[i].audioBuffer);
      audioPaths.push(ap);
    }
    if (musicBuffer && musicPath) {
      await fs.writeFile(musicPath, musicBuffer);
    }

    // === Fase 2: narração única (concat) ===
    let narrConcat = "";
    for (const ap of audioPaths) {
      narrConcat += `file '${ap.replace(/\\/g, "/")}'\n`;
    }
    await fs.writeFile(narrationConcatPath, narrConcat);
    await runFfmpeg((cmd) =>
      cmd
        .input(narrationConcatPath)
        .inputOptions(["-f concat", "-safe 0"])
        .audioCodec("copy")
        .output(narrationPath)
    );

    // === Fase 3: mixagem com DUCKING (M-03) ===
    if (musicPath) {
      await runFfmpeg((cmd) =>
        cmd
          .input(narrationPath)
          .input(musicPath)
          .complexFilter([
            // Narração duplicada: uma vai pro mix, outra controla o compressor.
            "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[narr][sc]",
            "[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.5[mus]",
            // Música comprimida PELO sinal da narração → abaixa quando há fala.
            "[mus][sc]sidechaincompress=threshold=0.03:ratio=12:attack=15:release=350[duck]",
            "[narr][duck]amix=inputs=2:duration=first:dropout_transition=2,volume=1.3[out]",
          ])
          .outputOptions(["-map [out]", "-c:a aac", "-b:a 192k"])
          .output(mixedAudioPath)
      );
    } else {
      await runFfmpeg((cmd) =>
        cmd
          .input(narrationPath)
          .audioCodec("aac")
          .outputOptions(["-b:a 192k"])
          .output(mixedAudioPath)
      );
    }

    // === Fase 4: montagem das cenas + legendas num único passe ===
    const n = narrationSegments.length;
    const filters: string[] = [];
    for (let i = 0; i < n; i++) {
      const dSec = narrationSegments[i].durationMs / 1000;
      if (segPaths[i].isClip) {
        // cover 1080x1920 + clona último frame (clipe curto) + corta na
        // duração EXATA da narração + fade-in (M-04).
        filters.push(
          `[${i}:v]scale=1080:1920:force_original_aspect_ratio=increase,` +
            `crop=1080:1920,setsar=1,fps=30,` +
            `tpad=stop_mode=clone:stop_duration=30,` +
            `trim=duration=${dSec.toFixed(3)},setpts=PTS-STARTPTS,` +
            `fade=t=in:st=0:d=0.3[v${i}]`
        );
      } else {
        // still 1080x1920 (gerador já entrega no formato) — só normaliza.
        filters.push(
          `[${i}:v]scale=1080:1920:force_original_aspect_ratio=decrease,` +
            `pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,` +
            `trim=duration=${dSec.toFixed(3)},setpts=PTS-STARTPTS,` +
            `fade=t=in:st=0:d=0.3[v${i}]`
        );
      }
    }
    const concatInputs = Array.from({ length: n }, (_, i) => `[v${i}]`).join("");
    filters.push(`${concatInputs}concat=n=${n}:v=1:a=0[vcat]`);

    const subs = buildSubtitleFilters(narrationSegments);
    // M-37: manchete por cima das legendas (zonas distintas: 24% vs 68%).
    const overlay = [subs, buildHeadlineFilters(headline)]
      .filter(Boolean)
      .join(",");
    filters.push(overlay ? `[vcat]${overlay}[vout]` : `[vcat]null[vout]`);

    await runFfmpeg((cmd) => {
      let c = cmd;
      for (let i = 0; i < n; i++) {
        c = c.input(segPaths[i].path);
        if (!segPaths[i].isClip) {
          // still vira vídeo: loop pelo tempo do segmento.
          const dSec = narrationSegments[i].durationMs / 1000;
          c = c.inputOptions([
            "-loop 1",
            `-t ${Math.max(dSec, 0.5).toFixed(3)}`,
            "-framerate 30",
          ]);
        }
      }
      c = c.input(mixedAudioPath);
      return c
        .complexFilter(filters)
        .outputOptions([
          "-map [vout]",
          `-map ${n}:a`,
          "-c:v libx264",
          "-pix_fmt yuv420p",
          "-b:v 4000k",
          "-movflags +faststart",
          "-shortest",
          "-r 30",
          "-c:a copy",
        ])
        .output(outputPath);
    });

    // === Fase 5: validação ===
    const videoBuffer = await fs.readFile(outputPath);
    if (videoBuffer.length > MAX_SIZE_BYTES) {
      throw new Error(
        `Video excede 100MB: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
      );
    }
    return videoBuffer;
  } finally {
    const allTempFiles = [
      ...segPaths.map((s) => s.path),
      ...audioPaths,
      narrationPath,
      narrationConcatPath,
      mixedAudioPath,
      outputPath,
    ];
    if (musicPath) allTempFiles.push(musicPath);
    await Promise.allSettled(
      allTempFiles.map((f) => fs.unlink(f).catch(() => {}))
    );
  }
}

// ============================================================
// M-37 — ABERTURA COM MANCHETE (formato "notícia" do benchmark)
// Title card editorial: a 1ª frase do roteiro vira TEXTO GRANDÃO em caixa
// alta sobre a primeira cena (0.2s–3s), estilo manchete de jornal — o
// padrão dos virais de notícia de IA. As legendas karaokê continuam
// rodando embaixo (y≈68%); a manchete ocupa o terço superior-central.
// ============================================================

/** Duração da manchete na tela (segundos). */
const HEADLINE_SECONDS = 3.0;
/** Máx. de caracteres por linha da manchete (fonte grande). */
const HEADLINE_LINE_CHARS = 20;
const HEADLINE_MAX_LINES = 4;

/**
 * Normaliza a 1ª frase do roteiro em texto de MANCHETE: caixa alta, sem
 * pontuação final, truncada com reticências se exceder o espaço. PURA.
 */
export function toHeadline(text: string | null | undefined): string | null {
  const clean = (text ?? "").trim().replace(/\s+/g, " ");
  if (!clean) return null;
  const upper = clean.toUpperCase().replace(/[.!?…]+$/, "");
  const maxChars = HEADLINE_LINE_CHARS * HEADLINE_MAX_LINES;
  if (upper.length <= maxChars) return upper;
  const cut = upper.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > maxChars * 0.6 ? lastSpace : maxChars - 1).trimEnd()}…`;
}

/** Quebra a manchete em linhas de até HEADLINE_LINE_CHARS. PURA. */
export function wrapHeadlineLines(headline: string): string[] {
  const words = headline.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= HEADLINE_LINE_CHARS || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, HEADLINE_MAX_LINES);
}

/**
 * Filtros drawtext da manchete (1 por linha, terço superior-central,
 * visível de 0.2s a HEADLINE_SECONDS). Retorna "" para headline vazia.
 */
export function buildHeadlineFilters(headline: string | null | undefined): string {
  const normalized = toHeadline(headline);
  if (!normalized) return "";
  const lines = wrapHeadlineLines(normalized);
  const fontClause = captionFontClause();

  const fontSize = 64;
  const lineStep = 78;
  const startYExpr = (i: number) => `h*0.24+${i * lineStep}`;

  return lines
    .map((line, i) => {
      const escaped = escapeDrawtext(line);
      return (
        `drawtext=${fontClause}text='${escaped}':fontsize=${fontSize}:fontcolor=white:` +
        `borderw=6:bordercolor=black@0.95:box=1:boxcolor=black@0.55:boxborderw=16:` +
        `x=(w-text_w)/2:y=${startYExpr(i)}:enable='between(t\\,0.2\\,${HEADLINE_SECONDS})'`
      );
    })
    .join(",");
}

/** Numero maximo de palavras por chunk de legenda (estilo reels palavra-a-palavra). */
const WORDS_PER_CHUNK = 3;

/**
 * Resolve a fonte bold das legendas e retorna o trecho `fontfile=...:` para o drawtext
 * (ou "" se a fonte nao existir — drawtext cai na fonte default do FFmpeg).
 * Override por env CAPTION_FONT_FILE; default: Inter-Bold.ttf empacotada no projeto.
 * O caminho e escapado para o filtergraph: barras invertidas viram "/" e ":" vira "\:"
 * (espacos sao preservados pois o filtro inteiro vai como UM argumento via .videoFilters()).
 */
function captionFontClause(): string {
  const fontPath =
    process.env.CAPTION_FONT_FILE ||
    path.join(process.cwd(), "src", "python", "fonts", "Inter-Bold.ttf");

  if (!existsSync(fontPath)) {
    return "";
  }

  // Aspas simples + colon escapado: forma que o filtergraph do FFmpeg aceita tanto
  // em caminhos Windows (C\:/...) quanto Linux (/app/...). Sem aspas, o ":" do drive
  // no Windows quebra o parser ("No option name near ...").
  const escaped = fontPath.replace(/\\/g, "/").replace(/:/g, "\\:");
  return `fontfile='${escaped}':`;
}

/**
 * Escapa texto para o filtro drawtext do FFmpeg.
 * IMPORTANTE: virgulas DEVEM ser escapadas — sem isso, textos em portugues com virgulas
 * quebram o filtro -vf inteiro em tempo de execucao (o FFmpeg interpreta como separador de filtro).
 * Tambem escapamos barras, aspas simples e dois pontos; quebras de linha viram espaco.
 */
function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, "\\\\\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/,/g, "\\,")
    .replace(/\n/g, " ");
}

/**
 * Divide um texto em chunks curtos (2-4 palavras) para animacao palavra-a-palavra.
 */
function chunkText(text: string, wordsPerChunk = WORDS_PER_CHUNK): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    chunks.push(words.slice(i, i + wordsPerChunk).join(" "));
  }
  return chunks;
}

/**
 * Constroi filtros drawtext do FFmpeg para legendas animadas estilo "karaoke".
 *
 * Cada NarrationSegment e quebrado em chunks curtos (2-4 palavras). O tempo do segmento
 * e distribuido proporcionalmente ao numero de palavras de cada chunk, de modo que os
 * chunks trocam no ritmo aproximado da narracao.
 *
 * Visual premium (Per D-14): fonte grande e bold, centralizada na faixa central-inferior
 * segura (~68% da altura), com caixa de fundo semi-transparente + contorno para legibilidade
 * total sobre qualquer fundo. Sem truncamento — o chunking resolve o comprimento.
 */
export function buildSubtitleFilters(segments: NarrationSegment[]): string {
  let currentTimeMs = 0;
  const filters: string[] = [];
  const fontClause = captionFontClause();

  for (const seg of segments) {
    const segStartMs = currentTimeMs;
    const segDurationMs = seg.durationMs;
    currentTimeMs += segDurationMs;

    const chunks = chunkText(seg.text);
    if (chunks.length === 0) continue;

    // Distribuir o tempo do segmento proporcionalmente ao numero de palavras de cada chunk.
    const chunkWordCounts = chunks.map(
      (c) => c.split(/\s+/).filter(Boolean).length
    );
    const totalWords = chunkWordCounts.reduce((a, b) => a + b, 0) || 1;

    let chunkStartMs = segStartMs;
    for (let i = 0; i < chunks.length; i++) {
      const share = chunkWordCounts[i] / totalWords;
      const chunkDurationMs = segDurationMs * share;
      const startSec = chunkStartMs / 1000;
      // Ultimo chunk termina exatamente no fim do segmento (evita drift de arredondamento).
      const endSec =
        i === chunks.length - 1
          ? (segStartMs + segDurationMs) / 1000
          : (chunkStartMs + chunkDurationMs) / 1000;
      chunkStartMs += chunkDurationMs;

      const escapedText = escapeDrawtext(chunks[i]);

      // fonte grande bold + caixa de fundo semi-transparente + contorno; y a ~68% da altura.
      filters.push(
        `drawtext=${fontClause}text='${escapedText}':fontsize=68:fontcolor=white:borderw=6:bordercolor=black@0.9:box=1:boxcolor=black@0.6:boxborderw=20:x=(w-text_w)/2:y=h*0.68:enable='between(t\\,${startSec}\\,${endSec})'`
      );
    }
  }

  return filters.join(",");
}

/**
 * Wrapper para rodar fluent-ffmpeg como Promise.
 */
function runFfmpeg(
  configure: (cmd: ffmpegLib.FfmpegCommand) => ffmpegLib.FfmpegCommand
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cmd = configure(ffmpegLib());
    cmd
      .on("end", () => resolve())
      .on("error", (err) => reject(new Error(`FFmpeg error: ${err.message}`)))
      .run();
  });
}
