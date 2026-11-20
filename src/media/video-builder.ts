import ffmpegLib from "fluent-ffmpeg";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import type { NarrationSegment } from "./tts-generator.js";
import {
  type ContentPlan,
  FACE_ONLY_TIPOS,
} from "../generation/talkinghead-planner.js";
import {
  detectSilences,
  keptSegments,
  remapWordsAfterSilenceCut,
  remapTime,
  totalRemoved,
} from "./silence-cut.js";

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
  /**
   * M-54 (doutrina @odanilogato) — frase-âncora do HOOK (TARJA VERMELHA 0-3s).
   * Substitui a manchete branca nos reels. Vazio → o chamador deve passar a 1ª
   * frase do roteiro como fallback (nunca fica sem hook).
   */
  hookFrase?: string | null;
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
    hookFrase = null,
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
  const sfxAudioPath = path.join(tmpDir, `sfx-${jobId}.aac`);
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

    // === Fase 4b: SFX sintéticos (M-54, gated por REEL_SFX) ===
    // Impacto no hook + whoosh nas trocas de slide + riser antes do CTA. Em
    // qualquer falha (ou REEL_SFX off) retorna o próprio mixedAudioPath.
    const { cutsSec, totalSec, ctaStartSec } =
      sfxTimeline(narrationSegments);
    const finalAudioPath = await applyReelSfx({
      inputAudioPath: mixedAudioPath,
      outputAudioPath: sfxAudioPath,
      cutsSec,
      totalSec,
      ctaStartSec,
    });

    // === Fase 5: Montar video final ===
    // Per D-14: legendas animadas palavra-a-palavra (estilo karaoke) via drawtext

    // Construir filtro de legendas animadas (varios drawtext por segmento)
    const drawtextFilters = buildSubtitleFilters(narrationSegments);

    // Filtro de vídeo: scale + pad para 1080x1920 + legendas animadas.
    // IMPORTANTE: passar via .videoFilters() e NÃO embutir "-vf <valor>" em
    // outputOptions — o fluent-ffmpeg quebra strings de outputOptions em espaços,
    // e o texto das legendas contém espaços, corrompendo a lista de argumentos.
    // M-54: a TARJA VERMELHA do hook substitui a manchete branca nos 0-3s.
    // CRÍTICO: `fps=30` ANTES dos drawtext. No concat demuxer cada still é UM
    // único frame (PTS no início do slot), então o `t` do drawtext não avança
    // dentro do still e o `enable='between(t,0.2,3)'` do hook NUNCA dispararia
    // (PTS=0 < 0.2). O fps=30 expande o still em frames com `t` crescente antes
    // do drawtext — o hook (e a legenda) passam a aparecer corretamente.
    const hookFilters = buildRedHookFilters(hookFrase);
    const videoFilter =
      `scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,fps=30,${drawtextFilters}` +
      (hookFilters ? `,${hookFilters}` : "");

    await runFfmpeg((cmd) => {
      const c = cmd
        .input(concatPath)
        .inputOptions(["-f concat", "-safe 0"])
        .input(finalAudioPath)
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
      sfxAudioPath,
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
  /**
   * M-54 (doutrina @odanilogato) — frase-âncora do HOOK (TARJA VERMELHA 0-3s).
   * Substitui a manchete branca nos reels. Ver VideoBuilderParams.hookFrase.
   */
  hookFrase?: string | null;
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
    hookFrase = null,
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
  const sfxAudioPath = path.join(tmpDir, `bsfx-${jobId}.aac`);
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
            // M-79 — música BEM mais baixa (0.18 vs 0.5): a voz tem que mandar.
            // Antes a trilha subia demais nas pausas e cobria a narração.
            "[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.18[mus]",
            // Música comprimida PELO sinal da narração → abaixa ainda mais quando há
            // fala (ducking mais agressivo: threshold menor, release mais curto).
            "[mus][sc]sidechaincompress=threshold=0.015:ratio=16:attack=10:release=250[duck]",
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

    // === Fase 3b: SFX sintéticos (M-54, gated por REEL_SFX) ===
    const { cutsSec, totalSec, ctaStartSec } = sfxTimeline(narrationSegments);
    const finalAudioPath = await applyReelSfx({
      inputAudioPath: mixedAudioPath,
      outputAudioPath: sfxAudioPath,
      cutsSec,
      totalSec,
      ctaStartSec,
    });

    // === Fase 4: montagem das cenas + legendas num único passe ===
    const n = narrationSegments.length;
    const filters: string[] = [];
    for (let i = 0; i < n; i++) {
      const dSec = narrationSegments[i].durationMs / 1000;
      if (segPaths[i].isClip) {
        // M-89/Bug-B — ENQUADRAMENTO: antes `force_original_aspect_ratio=increase,
        // crop=1080:1920` num clipe landscape (16:9) ampliava ~1.78x e CORTAVA ~68%
        // da largura, destruindo a leitura da UI (queixa do fundador: "zoom maior
        // que o adequado, impossibilita ver"). Agora CONTÉM a UI inteira (decrease)
        // sobre um FUNDO do próprio clipe BORRADO (preenche o 9:16 sem corte e sem
        // tarja preta). split=2: bg = cover+blur+escurecido; fg = contido e
        // centralizado por cima. format=yuv420p blinda o concat (pixfmt uniforme).
        const D = dSec.toFixed(3);
        filters.push(
          `[${i}:v]split=2[fg${i}][bg${i}];` +
            `[bg${i}]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,` +
            `setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=30,` +
            `trim=duration=${D},setpts=PTS-STARTPTS,boxblur=20:2,eq=brightness=-0.12[bb${i}];` +
            `[fg${i}]scale=1080:1920:force_original_aspect_ratio=decrease,setsar=1,fps=30,` +
            `tpad=stop_mode=clone:stop_duration=30,trim=duration=${D},setpts=PTS-STARTPTS[fc${i}];` +
            `[bb${i}][fc${i}]overlay=(W-w)/2:(H-h)/2,format=yuv420p,fade=t=in:st=0:d=0.3[v${i}]`
        );
      } else {
        // still 1080x1920 (gerador já entrega no formato) — contém sobre preto +
        // normaliza o pixfmt (format=yuv420p) p/ casar com o clipe no concat.
        filters.push(
          `[${i}:v]scale=1080:1920:force_original_aspect_ratio=decrease,` +
            `pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p,` +
            `trim=duration=${dSec.toFixed(3)},setpts=PTS-STARTPTS,` +
            `fade=t=in:st=0:d=0.3[v${i}]`
        );
      }
    }
    const concatInputs = Array.from({ length: n }, (_, i) => `[v${i}]`).join("");
    filters.push(`${concatInputs}concat=n=${n}:v=1:a=0[vcat]`);

    const subs = buildSubtitleFilters(narrationSegments);
    // M-54: hook vermelho por cima das legendas (zonas distintas: 20% vs 80%).
    const overlay = [subs, buildRedHookFilters(hookFrase)]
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
      c = c.input(finalAudioPath);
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
      sfxAudioPath,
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

// ============================================================
// M-54 — HOOK VERMELHO (doutrina @odanilogato): TARJA vermelha nos 0-3s.
// Substitui a manchete branca (buildHeadlineFilters) nos reels automáticos.
// Texto da frase-âncora do hook: BRANCO, CAIXA ALTA, bold, sobre uma TARJA
// vermelha (box=1 boxcolor=red@0.9 boxborderw grande), centralizado no terço
// superior, visível entre 0.2s e 3.0s. Se hookFrase vier vazio, o chamador
// passa um fallback (1ª frase do roteiro) — nunca fica sem hook.
// ============================================================

/** Duração do hook vermelho na tela (segundos). */
const RED_HOOK_SECONDS = 3.0;
/** Máx. de caracteres por linha do hook (fonte grande). */
const RED_HOOK_LINE_CHARS = 18;
const RED_HOOK_MAX_LINES = 3;

/**
 * Normaliza a frase-âncora do hook: caixa alta, sem pontuação final, espaços
 * colapsados, truncada com reticências se exceder o espaço da tarja. PURA.
 */
export function toRedHook(text: string | null | undefined): string | null {
  const clean = (text ?? "").trim().replace(/\s+/g, " ");
  if (!clean) return null;
  const upper = clean.toUpperCase().replace(/[.!?…]+$/, "");
  const maxChars = RED_HOOK_LINE_CHARS * RED_HOOK_MAX_LINES;
  if (upper.length <= maxChars) return upper;
  const cut = upper.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > maxChars * 0.6 ? lastSpace : maxChars - 1).trimEnd()}…`;
}

/** Quebra o hook em linhas de até RED_HOOK_LINE_CHARS. PURA. */
export function wrapRedHookLines(hook: string): string[] {
  const words = hook.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= RED_HOOK_LINE_CHARS || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, RED_HOOK_MAX_LINES);
}

/**
 * Filtros drawtext do HOOK VERMELHO (1 por linha, terço superior-central,
 * visível de 0.2s a RED_HOOK_SECONDS). Texto branco caixa-alta sobre tarja
 * vermelha. Retorna "" para hook vazio. PURA.
 */
export function buildRedHookFilters(hookFrase: string | null | undefined): string {
  const normalized = toRedHook(hookFrase);
  if (!normalized) return "";
  const lines = wrapRedHookLines(normalized);
  const fontClause = captionFontClause();

  const fontSize = 66;
  const lineStep = 84;
  const startYExpr = (i: number) => `h*0.20+${i * lineStep}`;

  return lines
    .map((line, i) => {
      const escaped = escapeDrawtext(line);
      return (
        `drawtext=${fontClause}text='${escaped}':fontsize=${fontSize}:fontcolor=white:` +
        `borderw=4:bordercolor=black@0.9:box=1:boxcolor=red@0.9:boxborderw=22:` +
        `x=(w-text_w)/2:y=${startYExpr(i)}:enable='between(t\\,0.2\\,${RED_HOOK_SECONDS})'`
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
// M-235 — exportada: a legenda do tweet-reel reusa a MESMA fonte/escape do caminho.
export function captionFontClause(): string {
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
 * M-79 — largura máx de um chunk de legenda em CARACTERES. A fontsize 56 (CAIXA
 * ALTA) num quadro de 1080px, ~18 chars já preenchem a faixa segura; acima disso
 * a legenda (centralizada, x=(w-text_w)/2) estoura dos DOIS lados e aparece
 * cortada. Quebrar por largura, não só por nº de palavras, mata o corte.
 */
const MAX_CHUNK_CHARS = 18;

/**
 * Divide um texto em chunks curtos para animação palavra-a-palavra. Limita por
 * nº de palavras (WORDS_PER_CHUNK) E por largura (MAX_CHUNK_CHARS) — o que vier
 * primeiro — para a legenda NUNCA cortar nas bordas. PURA e testável.
 */
export function chunkText(text: string, wordsPerChunk = WORDS_PER_CHUNK): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  let cur: string[] = [];
  let curChars = 0;
  for (const w of words) {
    const tentative = cur.length > 0 ? curChars + 1 + w.length : w.length;
    if (cur.length > 0 && (cur.length >= wordsPerChunk || tentative > MAX_CHUNK_CHARS)) {
      chunks.push(cur.join(" "));
      cur = [w];
      curChars = w.length;
    } else {
      cur.push(w);
      curChars = tentative;
    }
  }
  if (cur.length > 0) chunks.push(cur.join(" "));
  return chunks;
}

/**
 * Constroi filtros drawtext do FFmpeg para legendas animadas estilo "karaoke".
 *
 * Cada NarrationSegment e quebrado em chunks curtos (2-4 palavras). O tempo do segmento
 * e distribuido proporcionalmente ao numero de palavras de cada chunk, de modo que os
 * chunks trocam no ritmo aproximado da narracao.
 *
 * M-54 (doutrina @odanilogato) — LEGENDA AMARELA UNIVERSAL: os reels automáticos
 * (buildVideo/buildBrollVideo) agora usam o MESMO estilo aprovado do talking-head
 * (buildKaraokeCaptionFilters): AMARELA 0xFFE500, CAIXA ALTA, fontsize 56, borderw 6
 * preto + sombra, SEM caixa. A sincronia proporcional por palavras é preservada.
 * Posição na faixa central-inferior segura (~80% da altura), abaixo do hook vermelho.
 */
export function buildSubtitleFilters(segments: NarrationSegment[]): string {
  let currentTimeMs = 0;
  const filters: string[] = [];
  const fontClause = captionFontClause();

  for (const seg of segments) {
    const segStartMs = currentTimeMs;
    const segDurationMs = seg.durationMs;
    currentTimeMs += segDurationMs;

    // M-89/Bug-A — BURACO DE LEGENDA: um segmento com texto vazio/whitespace
    // (slide vazio por edge do scriptToSlides) fazia chunkText retornar [] e o
    // `continue` pulava a legenda da cena INTEIRA, em silêncio (queixa do
    // fundador: "uma fala ficou sem legenda"). Garante ≥1 chunk visível por
    // cena com áudio — nunca mais buraco. (Causa de raiz auditada: ver
    // scriptToSlides/generateNarrationSegments — texto da cena não deve vir vazio.)
    const chunks = chunkText(seg.text.trim() || "…");
    if (chunks.length === 0) continue; // rede de segurança (não deve mais ocorrer)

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

      // M-54: CAIXA ALTA + amarelo karaokê (estilo-alvo do talking-head). Sem box.
      const escapedText = escapeDrawtext(chunks[i].toUpperCase());

      // amarelo 0xFFE500, fontsize 56, borderw 6 preto + sombra; y a ~80% da altura.
      filters.push(
        `drawtext=${fontClause}text='${escapedText}':fontsize=56:fontcolor=0xFFE500:` +
          `borderw=6:bordercolor=black:shadowcolor=black@0.55:shadowx=3:shadowy=3:` +
          `x=(w-text_w)/2:y=h*0.80:enable='between(t\\,${startSec}\\,${endSec})'`
      );
    }
  }

  return filters.join(",");
}

// ============================================================
// TALKING-HEAD (W-41) — reel a partir de um VÍDEO DO ROSTO do usuário.
//
// Replica a EDL aprovada do protótipo (reel-teste/compose.py):
//   - 8 blocos contíguos cobrindo o vídeo, alternando 4 modos:
//       face  = rosto cheio 1080x1920 (mesmo timecode → lip sync)
//       split = b-roll 1080x960 (zoompan/Ken Burns) EM CIMA + rosto 1080x960
//               EMBAIXO (mesmo timecode) + divisória branca em y=958
//       full  = b-roll cheio 1080x1920 com zoompan
//       pip   = b-roll cheio 1080x1920 (zoompan) ATRÁS + avatar do rosto
//               430x764 com borda branca 5px no canto inf-esq (overlay 48,1090)
//   - ÁUDIO REAL do vídeo do rosto (sem TTS). Música opcional com ducking.
//   - legenda KARAOKÊ amarela (0xFFE500), CAIXA ALTA, fontsize 54, SEM caixa,
//     borderw 6 preto + sombra; chunks de 3 palavras com os timestamps REAIS.
//     RODÍZIO de altura por estrutura (caption_y do protótipo): face/full →
//     y=h*0.80; split → centro; pip → y=h*0.40. SEM manchete de abertura.
// ============================================================

/** Pausa (s) entre palavras que conta como limite de corte natural na EDL. */
const TH_PAUSE_GAP_SEC = 0.35;
/** Duração mínima (s) de um bloco da EDL — evita cortes nervosos. */
const TH_MIN_SEGMENT_SEC = 2.0;
/** Número de blocos da EDL (espelha os 8 do protótipo). */
const TH_SEGMENT_COUNT = 8;

type ThMode = "face" | "split" | "full" | "pip";

interface ThSegment {
  mode: ThMode;
  t0: number;
  t1: number;
  /** Índice 0-based do b-roll (no array brollBuffers) para split/full/pip. */
  brollIndex?: number;
}

export interface TalkingHeadParams {
  /** Caminho do vídeo do rosto em disco (use isto OU faceVideoBuffer). */
  faceVideoPath?: string;
  /** Buffer do vídeo do rosto (gravado em disco se faceVideoPath ausente). */
  faceVideoBuffer?: Buffer;
  /** M-68 #2 — b-roll 1:1 com os trechos elegíveis (em ordem t0): cada slot é a
   *  imagem daquele trecho, ou null se a geração falhou. O null preserva o
   *  alinhamento trecho↔imagem (o EDL cai pra 'face' no slot sem imagem em vez de
   *  exibir a imagem de outro trecho). No caminho heurístico (sem plano) o array
   *  é denso (só imagens), consumido por contagem em planTalkingHeadEdl. */
  brollBuffers: (Buffer | null)[];
  /** Timestamps por palavra (segundos) — legenda karaokê e cortes da EDL. */
  words: TranscribedWord[];
  /** Trilha opcional (ducking via sidechaincompress). Null = só o áudio do rosto. */
  musicBuffer?: Buffer | null;
  /** ID único para nomes de arquivo temp. */
  jobId: string;
  /**
   * F1.B (M-54) — frase-âncora do HOOK (TARJA VERMELHA 0-3s) no terço superior.
   * Derivada das primeiras palavras transcritas pelo chamador. Vazio/ausente →
   * sem hook (buildRedHookFilters trata string vazia → "").
   */
  hookFrase?: string | null;
  /**
   * F1.C — plano de conteúdo por trecho (do LLM, planTalkingHeadContent). Com
   * plano, a EDL vem de edlFromContentPlan (hook/CTA=face direto, explicação/demo
   * =b-roll). Ausente/vazio → fallback para a EDL heurística (planTalkingHeadEdl).
   */
  contentPlan?: ContentPlan | null;
}

/** Palavra com timestamps em segundos (espelha gemini-client.TranscribedWord). */
export interface TranscribedWord {
  word: string;
  start: number;
  end: number;
}

/** Nº de palavras iniciais usadas para derivar a frase-âncora do hook. */
const HOOK_FRASE_WORDS = 7;

/**
 * F1.B — deriva a frase-âncora do HOOK VERMELHO da 1ª FALA do vídeo: junta as
 * primeiras ~5-7 palavras transcritas. A normalização final (CAIXA ALTA, sem
 * pontuação final, 5-9 palavras por wrap) é feita por `toRedHook`/
 * `buildRedHookFilters` no chamador — aqui só montamos a frase-fonte. Vazio →
 * "" (o chamador/buildRedHookFilters trata como "sem hook"). PURA.
 *
 * @param words palavras transcritas com timestamps (1ª fala primeiro).
 * @param count nº de palavras iniciais (default HOOK_FRASE_WORDS = 7).
 */
export function hookFraseFromWords(
  words: TranscribedWord[] | null | undefined,
  count: number = HOOK_FRASE_WORDS
): string {
  if (!Array.isArray(words) || words.length === 0) return "";
  return words
    .slice(0, Math.max(1, count))
    .map((w) => w.word)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

const TH_SENT_END = [".", "!", "?"];

/**
 * Altura (expressão Y do drawtext) da legenda por ESTRUTURA do bloco — espelha
 * `caption_y(mode)` do protótipo: nunca tapa o rosto/cena.
 *   face/full → y=h*0.80      (rosto inteiro / b-roll cheio → embaixo)
 *   pip       → y=h*0.40      (avatar no canto inf-esq → legenda em cima)
 *   split     → y=(h-text_h)/2 (centro, entre b-roll em cima e rosto embaixo)
 * PURA.
 */
function captionYExpr(mode: ThMode): string {
  if (mode === "face" || mode === "full") return "h*0.80";
  if (mode === "pip") return "h*0.40";
  return "(h-text_h)/2";
}

/**
 * Modo do bloco da EDL que CONTÉM o instante t (espelha `mode_at(t)` do
 * protótipo). Sem EDL (ou t fora de qualquer bloco) cai para "split" (centro),
 * preservando o comportamento histórico de legenda centralizada. PURA.
 */
function modeAt(segs: ThSegment[] | undefined, t: number): ThMode {
  if (!segs || segs.length === 0) return "split";
  for (const s of segs) {
    if (t >= s.t0 && t < s.t1) return s.mode;
  }
  return segs[segs.length - 1].mode;
}

// ============================================================
// F1.B — KEN BURNS SUTIL no rosto (VÍDEO, não still).
//
// O avatar não pode ficar estático. Aplicamos um zoom MUITO sutil e LENTO sobre
// o VÍDEO do rosto. O `zoompan` da família `buildVideo`/b-roll é pensado para
// STILLS (1 frame → expande em `d` frames); aplicá-lo cru a um vídeo causa
// jitter (a origem do crop é arredondada a inteiro a cada frame). Aqui usamos a
// receita jitter-free para VÍDEO:
//   - `d=1`: zoompan emite EXATAMENTE 1 frame de saída por frame de entrada, ou
//     seja, segue o relógio real do clipe (NÃO mexe em PTS → ZERO drift; o `t`
//     do output continua sendo o relógio do rosto/áudio).
//   - upscale 2x ANTES (`scale=iw*2:ih*2`): o arredondamento da origem do crop
//     passa a ser sub-pixel no frame final → mata o tremor.
//   - zoom OSCILANTE por cosseno: amplitude ≤ amp (ex.: 1.08), período `cycleSec`,
//     começando e voltando a 1.0 (sem snap ao reiniciar o ciclo). `on/fps` é o
//     tempo decorrido (segundos) → animação lenta e contínua, sem tremor.
// PURA — só monta a string do filtro.
// ============================================================

/** Amplitude máxima do zoom Ken Burns no rosto (muito sutil). */
const KEN_BURNS_AMP = 1.08;
/** Período (s) de um ciclo de zoom in→out (lento). */
const KEN_BURNS_CYCLE_SEC = 8;
/** FPS de referência do output (casa com o `fps=30` da base). */
const KEN_BURNS_FPS = 30;

/**
 * Cláusula de filtro ffmpeg para um zoom Ken Burns sutil e SEM tremor sobre um
 * stream de VÍDEO já em `targetW`×`targetH`. Reutilizável (base do rosto, ou
 * qualquer vídeo). Retorna SÓ o trecho de filtros (sem labels) para ser
 * concatenado numa cadeia maior — o chamador prefixa `[in]` e sufixa `[out]`.
 *
 * @param targetW   largura final (px), ex.: 1080.
 * @param targetH   altura final (px), ex.: 1920.
 * @param amp       zoom máximo (≥1). Default KEN_BURNS_AMP (1.08).
 * @param cycleSec  período do ciclo in→out (s). Default KEN_BURNS_CYCLE_SEC.
 * @param fps       fps de referência. Default KEN_BURNS_FPS (30).
 * PURA.
 */
export function kenBurnsVideoClause(
  targetW: number,
  targetH: number,
  amp: number = KEN_BURNS_AMP,
  cycleSec: number = KEN_BURNS_CYCLE_SEC,
  fps: number = KEN_BURNS_FPS
): string {
  // Tempo decorrido (s) a partir do contador de frame de saída do zoompan.
  const tExpr = `on/${fps}`;
  // Oscilação 0→1→0 via cosseno: 0.5-0.5*cos(2*PI*t/cycle). Em t=0 vale 0
  // (zoom=1.0, sem snap); no meio do ciclo vale 1 (zoom=amp); volta a 0.
  const osc = `(0.5-0.5*cos(2*PI*(${tExpr})/${cycleSec}))`;
  const ampDelta = (amp - 1).toFixed(4);
  const zExpr = `1+${ampDelta}*${osc}`;
  // Upscale 2x antes do zoompan → arredondamento da origem do crop fica
  // sub-pixel no frame final (mata o jitter típico de zoompan-sobre-vídeo).
  return (
    `scale=${targetW * 2}:${targetH * 2}:flags=bicubic,` +
    `zoompan=z='${zExpr}':d=1:` +
    `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
    `fps=${fps}:s=${targetW}x${targetH}`
  );
}

/**
 * Constrói filtros drawtext da legenda KARAOKÊ a partir dos words com
 * timestamps REAIS. Amarelo 0xFFE500, CAIXA ALTA, fontsize 54, SEM caixa,
 * borderw 6 + sombra. Chunks de 3 palavras ou fim de frase (igual ao
 * caption_filters do compose.py).
 *
 * RODÍZIO por estrutura: a altura Y de cada chunk vem do MODO do bloco da EDL
 * que CONTÉM o start do chunk (`captionYExpr(modeAt(segs, start))`). Sem `segs`,
 * todos os chunks caem no centro (comportamento histórico). PURA.
 */
// M-80 — conectivos que NÃO viram palavra-chave de destaque (mesmo sendo longos).
// Comparados na forma normalizada (minúsculo, sem acento).
const CAPTION_STOPWORDS = new Set([
  "para", "como", "quando", "porque", "aquele", "aquela", "aqueles", "mesmo",
  "sobre", "entre", "dentro", "depois", "antes", "tambem", "ainda", "entao",
  "agora", "muito", "muita", "todos", "todas", "qualquer", "alguns", "algumas",
  "outro", "outra", "isso", "esses", "essas", "porem", "contudo", "enquanto",
]);

/**
 * M-80 — a palavra merece DESTAQUE colorido na legenda? Heurística sem LLM:
 * termo de conteúdo LONGO (≥6 letras) que não seja conectivo. Pega substantivos/
 * termos fortes ("inteligência", "ferramenta", "Perplexity") e ignora "quando",
 * "porque" etc. PURA.
 */
function isCaptionKeyword(word: string): boolean {
  const t = word
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z]/g, "");
  return t.length >= 6 && !CAPTION_STOPWORDS.has(t);
}

export function buildKaraokeCaptionFilters(
  words: TranscribedWord[],
  segs?: ThSegment[]
): string {
  const fontClause = captionFontClause();
  // M-80 — DESTAQUE de palavra-chave (régua diegoalmeida.ia): a palavra forte vira
  // seu PRÓPRIO chunk, renderizada em VERDE/AZUL alternado e MAIOR; o resto branco.
  // É o efeito-assinatura tipo CapCut/Hormozi. Cooldown de 4 palavras pra não
  // colorir demais. Gated por CAPTION_KEYWORD_HIGHLIGHT (default on).
  const HIGHLIGHT = !["0", "false", "off"].includes(
    (process.env.CAPTION_KEYWORD_HIGHLIGHT ?? "on").toLowerCase()
  );
  const KEYWORD_COLORS = ["0x14FF39", "0xFFB52E"]; // verde neon / âmbar (BGR p/ ffmpeg)
  const capColor = process.env.TH_CAPTION_COLOR || "white";

  type CapChunk = { words: TranscribedWord[]; keyword: boolean };
  const chunks: CapChunk[] = [];
  let cur: TranscribedWord[] = [];
  let sinceKw = 99;
  const flush = () => {
    if (cur.length) {
      chunks.push({ words: cur, keyword: false });
      cur = [];
    }
  };
  for (const w of words) {
    if (HIGHLIGHT && sinceKw >= 4 && isCaptionKeyword(w.word)) {
      flush();
      chunks.push({ words: [w], keyword: true });
      sinceKw = 0;
      continue;
    }
    cur.push(w);
    sinceKw++;
    const tok = w.word.replace(/["”’]+$/, "");
    const endsSentence = TH_SENT_END.some((p) => tok.endsWith(p));
    if (cur.length >= WORDS_PER_CHUNK || endsSentence) flush();
  }
  flush();

  const filters: string[] = [];
  let kwSeen = 0;
  for (let ci = 0; ci < chunks.length; ci++) {
    const ch = chunks[ci].words;
    const text = ch.map((w) => w.word).join(" ");
    const start = ch[0].start;
    const rawEnd = ch[ch.length - 1].end;
    // CLAMP anti-sobreposição: a janela `between` deste chunk NUNCA pode invadir
    // a do PRÓXIMO (timestamps às vezes se cruzam → duas legendas ao mesmo tempo).
    // Clampa o `end` ao `start` do próximo; guarda contra janela vazia/invertida.
    const nextStart =
      ci + 1 < chunks.length ? chunks[ci + 1].words[0].start : Infinity;
    let end = Math.min(rawEnd, nextStart);
    if (end <= start) {
      end = Number.isFinite(nextStart)
        ? Math.min(start + 0.3, nextStart)
        : start + 0.3;
    }
    const startStr = Number(start.toFixed(3));
    const endStr = Number(end.toFixed(3));
    const yExpr = captionYExpr(modeAt(segs, start));
    const escaped = escapeDrawtext(text.toUpperCase());
    // Palavra-chave → cor (alternada) + maior; resto → branca (TH_CAPTION_COLOR).
    const isKw = chunks[ci].keyword;
    const color = isKw
      ? KEYWORD_COLORS[kwSeen++ % KEYWORD_COLORS.length]
      : capColor;
    const fsize = isKw ? 66 : 54;
    filters.push(
      `drawtext=${fontClause}text='${escaped}':fontsize=${fsize}:fontcolor=${color}:` +
        `borderw=6:bordercolor=black:shadowcolor=black@0.6:shadowx=3:shadowy=3:` +
        `x=(w-text_w)/2:y=${yExpr}:enable='between(t\\,${startStr}\\,${endStr})'`
    );
  }
  return filters.join(",");
}

/**
 * Deriva a EDL (blocos contíguos cobrindo [0, duration]) a partir dos limites
 * de frase/pausa dos words. Alterna face/split/full com o rosto presente na
 * MAIORIA (face + split = rosto na tela). PURA e determinística.
 *
 * Estratégia: encontra candidatos de corte (fim de frase ou pausa > gap),
 * escolhe ~TH_SEGMENT_COUNT cortes bem espaçados, e atribui modos num padrão
 * que espelha o protótipo (começa/termina em face; intercala split; um full e
 * um pip no meio quando há b-roll suficiente). b-roll é atribuído
 * sequencialmente aos blocos split/full/pip.
 */
export function planTalkingHeadEdl(
  words: TranscribedWord[],
  duration: number,
  brollCount: number
): ThSegment[] {
  if (duration <= 0) return [];

  // Candidatos de corte: fim de frase OU pausa longa entre palavras.
  const candidates: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const tok = w.word.replace(/["”’]+$/, "");
    const endsSentence = TH_SENT_END.some((p) => tok.endsWith(p));
    const next = words[i + 1];
    const pause = next ? next.start - w.end : 0;
    if (endsSentence || pause >= TH_PAUSE_GAP_SEC) {
      const cut = next ? (w.end + next.start) / 2 : w.end;
      if (cut > TH_MIN_SEGMENT_SEC && cut < duration - TH_MIN_SEGMENT_SEC) {
        candidates.push(Number(cut.toFixed(3)));
      }
    }
  }

  // Alvo de cortes: TH_SEGMENT_COUNT-1, mas no máximo o que a duração comporta.
  const maxByDuration = Math.max(
    0,
    Math.floor(duration / TH_MIN_SEGMENT_SEC) - 1
  );
  const targetCuts = Math.min(TH_SEGMENT_COUNT - 1, maxByDuration);

  // Seleção espaçada: escolhe os candidatos mais próximos de marcos uniformes,
  // respeitando distância mínima entre cortes.
  const cuts: number[] = [];
  if (candidates.length > 0 && targetCuts > 0) {
    for (let k = 1; k <= targetCuts; k++) {
      const ideal = (duration * k) / (targetCuts + 1);
      let best = candidates[0];
      let bestDist = Infinity;
      for (const c of candidates) {
        const d = Math.abs(c - ideal);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      const last = cuts.length ? cuts[cuts.length - 1] : 0;
      if (best - last >= TH_MIN_SEGMENT_SEC && best < duration - TH_MIN_SEGMENT_SEC) {
        cuts.push(best);
      }
    }
  }

  // Fallback: se a transcrição não deu cortes naturais suficientes, corta
  // uniformemente (a EDL precisa de variação visual mesmo sem pontuação).
  if (cuts.length === 0 && duration > TH_MIN_SEGMENT_SEC * 2) {
    const n = Math.min(targetCuts, Math.max(1, Math.round(duration / 5)));
    for (let k = 1; k <= n; k++) {
      cuts.push(Number(((duration * k) / (n + 1)).toFixed(3)));
    }
  }

  // Limites dos blocos.
  const bounds = [0, ...cuts, duration];
  const segs: ThSegment[] = [];
  const segCount = bounds.length - 1;
  // M-80 — SPLIT DOMINANTE (régua diegoalmeida.ia): o rosto fica embaixo e o
  // visual relevante em cima quase o tempo TODO. Face puro só no 1º bloco (hook)
  // e no último (CTA). O b-roll CICLA (reusa quando há menos imagens que blocos)
  // pra o split NUNCA cair em rosto-cheio por falta de imagem — era o que fazia
  // a 2ª metade do reel virar só rosto. Sem nenhum b-roll → tudo face (fallback).
  let splitOrdinal = 0;
  for (let i = 0; i < segCount; i++) {
    const t0 = bounds[i];
    const t1 = bounds[i + 1];
    const isEdge = i === 0 || i === segCount - 1;
    const mode: ThMode = isEdge || brollCount <= 0 ? "face" : "split";
    const seg: ThSegment = { mode, t0, t1 };
    if (mode === "split") {
      seg.brollIndex = splitOrdinal % brollCount;
      splitOrdinal++;
    }
    segs.push(seg);
  }
  return segs;
}

/**
 * F1.C — Mapeia um ContentPlan (do LLM) → EDL (ThSegment[]) contígua cobrindo
 * [0, duration]. Regras:
 *   - tratamento "broll" + brollNeeded + b-roll disponível → "split" (avatar +
 *     b-roll demonstrativo). B-roll esgotado → cai para "face".
 *   - tratamento "face-direct" → "face" (avatar direto, só Ken Burns).
 *   - REGRA DURA: trechos hook/intro/cta/payoff são SEMPRE "face" (avatar pra
 *     câmera), mesmo se o LLM marcar b-roll (FACE_ONLY_TIPOS) — pedido do fundador.
 * Garante contiguidade (1º começa em 0, último termina em duration, sem gaps) e
 * funde trechos curtos (< TH_MIN_SEGMENT_SEC) no anterior. PURA e determinística.
 * Plano vazio / duração inválida → [] (o chamador cai no planTalkingHeadEdl).
 */
export function edlFromContentPlan(
  plan: ContentPlan,
  duration: number,
  // M-68 #2 — mapa ordinal-do-trecho-elegível → índice do input de b-roll
  // (-1 = imagem faltou). O ordinal é a posição do trecho entre os elegíveis a
  // b-roll, em ordem t0 — a MESMA enumeração que o task usou ao gerar as imagens.
  brollInputByOrdinal: number[]
): ThSegment[] {
  if (duration <= 0 || !plan?.trechos?.length) return [];

  const trechos = plan.trechos
    .map((t) => ({
      ...t,
      t0: Math.max(0, Math.min(t.t0, duration)),
      t1: Math.max(0, Math.min(t.t1, duration)),
    }))
    .sort((a, b) => a.t0 - b.t0);
  if (trechos.length === 0) return [];

  const segs: ThSegment[] = [];
  // Ordinal do trecho ENTRE OS ELEGÍVEIS a b-roll. Avança para TODO trecho
  // elegível (inclusive os descartados/fundidos) para casar 1:1 com a ordem em
  // que o task gerou as imagens — senão uma falha/fusão deslocaria os índices.
  let brollOrdinal = 0;
  let cursor = 0;
  for (let i = 0; i < trechos.length; i++) {
    const t = trechos[i];
    const eligible =
      !FACE_ONLY_TIPOS.has(t.tipo) && t.tratamento === "broll" && t.brollNeeded;
    const t0 = i === 0 ? 0 : cursor;
    const t1 = i === trechos.length - 1 ? duration : Math.max(t0, t.t1);
    if (t1 <= t0) {
      if (eligible) brollOrdinal++; // consome o slot do trecho descartado
      continue;
    }

    // Trecho curto demais → funde no anterior (evita blocos minúsculos).
    if (t1 - t0 < TH_MIN_SEGMENT_SEC && segs.length > 0) {
      segs[segs.length - 1].t1 = t1;
      cursor = t1;
      if (eligible) brollOrdinal++; // o task gerou imagem p/ este trecho fundido
      continue;
    }

    // Tratamento → modo. Regra dura: hook/intro/cta/payoff = face SEMPRE; e um
    // trecho elegível cuja imagem faltou (input -1) também cai pra face (mostra o
    // avatar, nunca a imagem de outra cena).
    const input = eligible ? brollInputByOrdinal[brollOrdinal] : undefined;
    const wantsBroll = input !== undefined && input >= 0;
    const seg: ThSegment = { mode: wantsBroll ? "split" : "face", t0, t1 };
    if (wantsBroll) seg.brollIndex = input;
    if (eligible) brollOrdinal++;
    segs.push(seg);
    cursor = t1;
  }

  if (segs.length === 0) return [];
  segs[segs.length - 1].t1 = duration; // garante cobertura até o fim
  return segs;
}

/**
 * Constrói o FILTERGRAPH do talking-head em arquitetura de TIMELINE CONTÍNUA
 * (base + overlays temporizados) — PURA, testável sem ffmpeg.
 *
 * ARQUITETURA (mata o drift da legenda na raiz):
 *   - O vídeo do rosto toca 0→fim como BASE, SEM `trim`/`concat`. Logo o relógio
 *     `t` do output É o relógio real do rosto/áudio → os timestamps ABSOLUTOS
 *     das palavras (legenda) voltam a casar sem nenhuma re-cronometragem.
 *   - Cada segmento da EDL com b-roll (full/split/pip) entra como OVERLAY
 *     gateado por `enable='between(t,t0,t1)'` no MESMO relógio do `[base]`.
 *   - b-roll é STILL (PNG, 1 frame por input no ffmpeg): o zoompan Ken Burns o
 *     expande em `dFrames` e `setpts=PTS-STARTPTS+t0/TB` posiciona o início da
 *     animação no instante t0 da base. As cópias do rosto (split/pip) NÃO
 *     deslocam PTS — compartilham o relógio da base, então frame@t mostra
 *     face-time=t (lip sync preservado).
 *
 * Mapeamento de inputs (espelha buildTalkingHeadVideo):
 *   input 0      = rosto (com marca removida se aplicável)
 *   inputs 1..N  = b-roll PNGs (1 frame cada → zoompan expande)
 *
 * Splits do rosto: 1 cópia para a BASE + 1 por segmento split (rosto embaixo)
 * + 1 por segmento pip (avatar). Segmentos `face` NÃO consomem cópia: a base já
 * mostra o rosto naquele intervalo.
 *
 * F1.B: a BASE recebe KEN BURNS sutil (kenBurnsVideoClause) — o rosto deixa de
 * ficar estático SEM reintroduzir drift (zoompan d=1 segue o relógio do clipe).
 * O HOOK VERMELHO (buildRedHookFilters) entra no FIM da cadeia, no terço
 * superior (y≈20%), sem colidir com a legenda (y≈80%).
 *
 * @returns array de cláusulas do complexFilter terminando em [vout].
 */
export function buildContinuousTalkingHeadGraph(
  segs: ThSegment[],
  words: TranscribedWord[],
  hookFrase?: string | null
): string[] {
  const filters: string[] = [];

  // Cópias do rosto necessárias: BASE + bottom de cada split + avatar de cada pip.
  const faceCopyCount = segs.filter(
    (s) => s.mode === "split" || s.mode === "pip"
  ).length;
  const totalFaceStreams = 1 + faceCopyCount; // +1 = base
  const faceLabels = Array.from(
    { length: totalFaceStreams },
    (_, i) => `face${i}`
  );
  if (totalFaceStreams === 1) {
    filters.push(`[0:v]null[${faceLabels[0]}]`);
  } else {
    filters.push(`[0:v]split=${totalFaceStreams}[${faceLabels.join("][")}]`);
  }

  // BASE contínua: o rosto inteiro 0→fim, normalizado. UM relógio só.
  // F1.B: Ken Burns sutil ENTRE o crop a 1080x1920 e o format final — zoompan
  // d=1 segue o relógio do clipe (NÃO mexe em PTS → o `t` da base segue sendo o
  // relógio real do rosto/áudio, drift continua morto).
  filters.push(
    `[${faceLabels[0]}]scale=1080:1920:force_original_aspect_ratio=increase,` +
      `crop=1080:1920,setsar=1,fps=30,` +
      `${kenBurnsVideoClause(1080, 1920)},` +
      `setsar=1,format=yuv420p[base]`
  );

  // Cursor das cópias do rosto (face1, face2, ...) consumidas por split/pip.
  let faceCopyCursor = 1;
  // Label encadeado da composição (começa na base; cada overlay alimenta o próximo).
  let prevLabel = "base";

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.mode === "face") continue; // base já cobre o intervalo.

    const t0 = seg.t0.toFixed(3);
    const t1 = seg.t1.toFixed(3);
    const enable = `enable='between(t\\,${t0}\\,${t1})'`;
    const dFrames = Math.max(1, Math.round((seg.t1 - seg.t0) * 30));
    const bi = (seg.brollIndex ?? 0) + 1; // input do b-roll no ffmpeg

    if (seg.mode === "full") {
      // b-roll tela cheia com zoompan, posicionado em t0.
      filters.push(
        `[${bi}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,` +
          `zoompan=z='min(zoom+0.0010\\,1.15)':d=${dFrames}:` +
          `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=30:s=1080x1920,` +
          `setsar=1,setpts=PTS-STARTPTS+${t0}/TB,format=yuva420p[ov${i}]`
      );
      filters.push(
        `[${prevLabel}][ov${i}]overlay=0:0:${enable}:format=auto,` +
          `setsar=1[comp${i}]`
      );
      prevLabel = `comp${i}`;
    } else if (seg.mode === "pip") {
      // pip: b-roll cheio (zoompan) cobrindo a tela + avatar pequeno do rosto
      // 430x764 com borda branca 5px no canto inf-esq (overlay 48,1090). O
      // avatar compartilha o relógio da base (sem shift) → lip sync.
      const fl = faceLabels[faceCopyCursor++];
      filters.push(
        `[${bi}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,` +
          `zoompan=z='min(zoom+0.0010\\,1.15)':d=${dFrames}:` +
          `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=30:s=1080x1920,` +
          `setsar=1,setpts=PTS-STARTPTS+${t0}/TB,format=yuva420p[ovbg${i}]`
      );
      filters.push(
        `[${fl}]scale=430:764:force_original_aspect_ratio=increase,crop=430:764,` +
          `setsar=1,fps=30,pad=440:774:5:5:white,format=yuva420p[ovav${i}]`
      );
      filters.push(
        `[${prevLabel}][ovbg${i}]overlay=0:0:${enable}:format=auto[pipbg${i}]`
      );
      filters.push(
        `[pipbg${i}][ovav${i}]overlay=48:1090:${enable}:format=auto,` +
          `setsar=1[comp${i}]`
      );
      prevLabel = `comp${i}`;
    } else {
      // split: b-roll na METADE DE CIMA (1080x960, y=0) + cópia do rosto na
      // METADE DE BAIXO (1080x960, y=960) + divisória branca em y=958. O rosto
      // de baixo compartilha o relógio da base (sem shift) → lip sync.
      const fl = faceLabels[faceCopyCursor++];
      filters.push(
        `[${bi}:v]scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,` +
          `zoompan=z='min(zoom+0.0008\\,1.12)':d=${dFrames}:` +
          `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=30:s=1080x960,` +
          `setsar=1,setpts=PTS-STARTPTS+${t0}/TB,format=yuva420p[ovtop${i}]`
      );
      filters.push(
        `[${fl}]scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,` +
          `setsar=1,fps=30,format=yuva420p[ovbot${i}]`
      );
      filters.push(
        `[${prevLabel}][ovtop${i}]overlay=0:0:${enable}:format=auto[sptop${i}]`
      );
      filters.push(
        `[sptop${i}][ovbot${i}]overlay=0:960:${enable}:format=auto,` +
          `drawbox=x=0:y=958:w=1080:h=4:color=white@0.85:t=fill:${enable},` +
          `setsar=1[comp${i}]`
      );
      prevLabel = `comp${i}`;
    }
  }

  // LEGENDA (rodízio de altura por modo) + HOOK ficam no FIM da cadeia, sobre o
  // vídeo composto. `t` é o relógio real da base → timestamps absolutos casam.
  // F1.B: o HOOK VERMELHO (terço superior, y≈20%, 0.2-3s) é concatenado APÓS a
  // legenda (y≈80%) — zonas distintas, sem colisão. hookFrase vazia → "".
  const caption = buildKaraokeCaptionFilters(words, segs);
  const overlay = [caption, buildRedHookFilters(hookFrase)]
    .filter(Boolean)
    .join(",");
  filters.push(
    overlay ? `[${prevLabel}]${overlay}[vout]` : `[${prevLabel}]null[vout]`
  );
  return filters;
}

/** Corte de silêncio ligado? Default OFF (opt-in via TALKINGHEAD_SILENCE_CUT). */
export function silenceCutEnabled(): boolean {
  return ["on", "1", "true", "yes"].includes(
    (process.env.TALKINGHEAD_SILENCE_CUT ?? "off").toLowerCase()
  );
}

/**
 * F1.D — reescreve o clipe (vídeo+áudio JUNTOS) mantendo só os `kept` segmentos
 * (remove as pausas longas → ritmo). Usa trim+concat (robusto e frame-accurate):
 * cada segmento vira um trim (vídeo) + atrim (áudio) com setpts=PTS-STARTPTS
 * (zera o relógio do segmento), e os segmentos são CONCATENADOS na ordem. Vídeo
 * e áudio são recortados nas MESMAS janelas → A/V em sync por construção. (O
 * select/aselect anterior não compactava a timeline — duração ficava cheia.)
 * Retorna o caminho do clipe encurtado. Lança em falha (o chamador trata como
 * fallback → clipe original).
 */
export async function applySilenceCut(
  facePath: string,
  kept: Array<{ start: number; end: number }>,
  jobId: string
): Promise<string> {
  if (kept.length === 0) {
    throw new Error("applySilenceCut: nenhum segmento a manter");
  }
  const outPath = path.join(os.tmpdir(), `thcut-${jobId}.mp4`);
  const n = kept.length;
  const vTrims = kept.map(
    (k, i) =>
      `[0:v]trim=start=${k.start.toFixed(3)}:end=${k.end.toFixed(3)},` +
      `setpts=PTS-STARTPTS[v${i}]`
  );
  const aTrims = kept.map(
    (k, i) =>
      `[0:a]atrim=start=${k.start.toFixed(3)}:end=${k.end.toFixed(3)},` +
      `asetpts=PTS-STARTPTS[a${i}]`
  );
  const vConcat =
    kept.map((_, i) => `[v${i}]`).join("") + `concat=n=${n}:v=1:a=0[v]`;
  const aConcat =
    kept.map((_, i) => `[a${i}]`).join("") + `concat=n=${n}:v=0:a=1[a]`;
  await runFfmpeg((cmd) =>
    cmd
      .input(facePath)
      .complexFilter([...vTrims, ...aTrims, vConcat, aConcat])
      .outputOptions([
        "-map [v]",
        "-map [a]",
        "-c:v libx264",
        "-preset fast",
        "-crf 20",
        "-pix_fmt yuv420p",
        "-c:a aac",
        "-b:a 192k",
      ])
      .output(outPath)
  );
  return outPath;
}

/**
 * Monta o reel TALKING-HEAD 9:16 (1080x1920) a partir do vídeo do rosto +
 * b-roll por IA + legenda karaokê, replicando a EDL do protótipo. Áudio = áudio
 * REAL do vídeo do rosto; música opcional com ducking. Retorna Buffer do MP4.
 */
export async function buildTalkingHeadVideo(
  params: TalkingHeadParams
): Promise<Buffer> {
  const {
    brollBuffers,
    musicBuffer = null,
    jobId,
    hookFrase = null,
  } = params;
  // F1.D pode REESCREVER words (remap após o corte de silêncio) → mutável.
  let words = params.words;
  const tmpDir = os.tmpdir();

  if (!params.faceVideoPath && !params.faceVideoBuffer) {
    throw new Error("buildTalkingHeadVideo: faceVideoPath ou faceVideoBuffer obrigatório");
  }
  if (!Array.isArray(words) || words.length === 0) {
    throw new Error("buildTalkingHeadVideo: words (transcrição) vazio");
  }

  // Materializa o vídeo do rosto se veio como Buffer.
  let facePath = params.faceVideoPath ?? "";
  let faceIsTemp = false;
  const brollPaths: string[] = [];
  const musicPath = musicBuffer ? path.join(tmpDir, `thmusic-${jobId}.mp3`) : null;
  const audioMixPath = path.join(tmpDir, `thmix-${jobId}.aac`);
  const sfxAudioPath = path.join(tmpDir, `thsfx-${jobId}.aac`);
  const outputPath = path.join(tmpDir, `threel-${jobId}.mp4`);

  // Caminho do clipe do rosto APÓS remoção de marca d'água (pode ser igual a facePath).
  // Inicializado após materializar o Buffer no try.
  let faceForEdl = "";

  try {
    if (!facePath && params.faceVideoBuffer) {
      facePath = path.join(tmpDir, `thface-${jobId}.mp4`);
      await fs.writeFile(facePath, params.faceVideoBuffer);
      faceIsTemp = true;
    }

    // === Pré-processamento opcional: remoção da marca d'água do Flow ✦ ===
    // Ativado por FLOW_WATERMARK_REMOVAL=on. Degradação graciosa: qualquer
    // falha (inclusive no probe de dimensões) mantém o clipe original sem
    // quebrar o reel.
    faceForEdl = facePath;
    let wmInfo: ReturnType<typeof flowWatermarkFilter> = null;
    if (flowWatermarkEnabled()) {
      try {
        const { width: faceW, height: faceH } = await probeVideoDimensions(facePath);
        wmInfo = flowWatermarkFilter(faceW, faceH);
      } catch (dimErr) {
        console.warn(
          `[video-builder] Probe de dimensões falhou, pulando remoção de marca d'água: ${
            dimErr instanceof Error ? dimErr.message : String(dimErr)
          }`
        );
      }
    }
    if (wmInfo) {
      const wmOutputPath = path.join(tmpDir, `thface-nowm-${jobId}.mp4`);
      try {
        if (wmInfo.method === "blur") {
          // blur usa filter_complex (dois streams do mesmo input) com label [wm_out].
          await runFfmpeg((cmd) =>
            cmd
              .input(facePath)
              .complexFilter([wmInfo.filter])
              .outputOptions([
                "-map [wm_out]",
                "-c:v libx264",
                "-preset fast",
                "-crf 20",
                "-pix_fmt yuv420p",
                "-c:a copy",
              ])
              .output(wmOutputPath)
          );
        } else {
          // delogo e box: filtro de vídeo simples.
          await runFfmpeg((cmd) =>
            cmd
              .input(facePath)
              .videoFilters(wmInfo.filter)
              .outputOptions([
                "-c:v libx264",
                "-preset fast",
                "-crf 20",
                "-pix_fmt yuv420p",
                "-c:a copy",
              ])
              .output(wmOutputPath)
          );
        }
        faceForEdl = wmOutputPath;
        console.info(`[video-builder] Marca d'água removida (${wmInfo.method}): ${wmOutputPath}`);
      } catch (wmErr) {
        console.warn(
          `[video-builder] Remoção de marca d'água falhou, usando clipe original: ${
            wmErr instanceof Error ? wmErr.message : String(wmErr)
          }`
        );
        // wmOutputPath pode ter ficado incompleto; não adicionar ao cleanup.
        faceForEdl = facePath;
      }
    }

    // M-68 #2 — escreve PNG só para slots COM imagem e guarda o mapa
    // ordinal-do-trecho → índice do input de b-roll (-1 = imagem faltou). Assim
    // o EDL casa cada trecho com a SUA imagem (não com a do trecho seguinte
    // quando uma geração falha) e cai pra 'face' quando o slot é -1.
    const brollInputByOrdinal: number[] = [];
    for (let i = 0; i < brollBuffers.length; i++) {
      const buf = brollBuffers[i];
      if (buf && buf.length > 0) {
        const p = path.join(tmpDir, `thbroll-${jobId}-${i}.png`);
        await fs.writeFile(p, buf);
        brollInputByOrdinal.push(brollPaths.length);
        brollPaths.push(p);
      } else {
        brollInputByOrdinal.push(-1);
      }
    }
    if (musicBuffer && musicPath) {
      await fs.writeFile(musicPath, musicBuffer);
    }

    // Duração real do vídeo do rosto (ffprobe) — base da EDL.
    // Usa faceForEdl (clipe com marca removida se disponível, ou original).
    let duration = await probeDurationSec(faceForEdl);
    if (!Number.isFinite(duration) || duration < MIN_DURATION_MS / 1000) {
      throw new Error(`Vídeo do rosto muito curto (${duration}s)`);
    }
    if (duration > MAX_DURATION_MS / 1000) {
      throw new Error(`Vídeo do rosto muito longo (${duration}s, máx 90s)`);
    }

    // === F1.D — CORTE DE SILÊNCIO (gated TALKINGHEAD_SILENCE_CUT, default off) ===
    // Reescreve o clipe base removendo pausas longas + remapeia words E o PLANO
    // (trechos) pra nova timeline encurtada. Fallback TOTAL: qualquer falha
    // mantém clipe/words/duração originais (nunca quebra o reel).
    let effectivePlan = params.contentPlan ?? null;
    if (silenceCutEnabled()) {
      try {
        const gaps = detectSilences(words);
        if (gaps.length > 0) {
          const cutPath = await applySilenceCut(
            faceForEdl,
            keptSegments(gaps, duration),
            jobId
          );
          faceForEdl = cutPath;
          words = remapWordsAfterSilenceCut(words, gaps);
          if (effectivePlan) {
            effectivePlan = {
              ...effectivePlan,
              trechos: effectivePlan.trechos.map((t) => ({
                ...t,
                t0: remapTime(t.t0, gaps),
                t1: remapTime(t.t1, gaps),
              })),
            };
          }
          const probed = await probeDurationSec(faceForEdl);
          duration =
            Number.isFinite(probed) && probed > 0
              ? probed
              : duration - totalRemoved(gaps);
          console.info(
            `[video-builder] corte de silêncio: -${totalRemoved(gaps)}s (${gaps.length} pausas) -> ${duration.toFixed(2)}s`
          );
        }
      } catch (scErr) {
        console.warn(
          `[video-builder] corte de silêncio falhou, clipe original: ${
            scErr instanceof Error ? scErr.message : String(scErr)
          }`
        );
      }
    }

    // F1.C — a EDL vem do PLANO de conteúdo (hook/CTA=face, explicação=b-roll)
    // quando há plano; senão (ou se o plano mapear vazio) cai na heurística.
    let segs = effectivePlan
      ? edlFromContentPlan(effectivePlan, duration, brollInputByOrdinal)
      : [];
    if (segs.length === 0) {
      segs = planTalkingHeadEdl(words, duration, brollPaths.length);
    }
    if (segs.length === 0) {
      throw new Error("buildTalkingHeadVideo: EDL vazia");
    }

    // === Mixagem de áudio: áudio do rosto (+ música com ducking) ===
    // Usa faceForEdl para extrair o áudio (o clipe pré-processado mantém o áudio original).
    if (musicPath) {
      await runFfmpeg((cmd) =>
        cmd
          .input(faceForEdl)
          .input(musicPath)
          .complexFilter([
            "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[voice][sc]",
            "[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.5[mus]",
            "[mus][sc]sidechaincompress=threshold=0.03:ratio=12:attack=15:release=350[duck]",
            "[voice][duck]amix=inputs=2:duration=first:dropout_transition=2,volume=1.2[out]",
          ])
          .outputOptions(["-map [out]", "-c:a aac", "-b:a 192k"])
          .output(audioMixPath)
      );
    } else {
      await runFfmpeg((cmd) =>
        cmd
          .input(faceForEdl)
          .outputOptions(["-map 0:a", "-c:a aac", "-b:a 192k"])
          .output(audioMixPath)
      );
    }

    // === SFX sintéticos (M-54/F1.B, gated por REEL_SFX) ===
    // Impacto no hook + whoosh nas trocas de cena da EDL + riser antes do CTA
    // (última cena). Timeline derivada da EDL (sfxTimelineFromEdl). Em qualquer
    // falha (ou REEL_SFX off) retorna o próprio audioMixPath — o reel nunca
    // quebra por causa do SFX (igual buildBrollVideo).
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl(segs);
    const finalAudioPath = await applyReelSfx({
      inputAudioPath: audioMixPath,
      outputAudioPath: sfxAudioPath,
      cutsSec,
      totalSec,
      ctaStartSec,
    });

    // === Filtergraph de vídeo: TIMELINE CONTÍNUA (base + overlays) ===
    // Reescrito de "trim+concat de segmentos" para BASE contínua + overlays
    // temporizados. Mantém UM relógio só (o do rosto/áudio) → mata o drift da
    // legenda na raiz. Ver buildContinuousTalkingHeadGraph. F1.B: Ken Burns na
    // base + hook vermelho no fim da cadeia.
    const filters = buildContinuousTalkingHeadGraph(segs, words, hookFrase);

    await runFfmpeg((cmd) => {
      let c = cmd.input(faceForEdl); // input 0 (rosto, com marca removida se aplicável)
      for (const bp of brollPaths) c = c.input(bp); // inputs 1..N (imagens)
      c = c.input(finalAudioPath); // input N+1 = áudio mixado (+ SFX se ligado)
      const audioInputIdx = brollPaths.length + 1;
      return c
        .complexFilter(filters)
        .outputOptions([
          "-map [vout]",
          `-map ${audioInputIdx}:a`,
          "-c:v libx264",
          "-preset fast",
          "-crf 20",
          "-pix_fmt yuv420p",
          "-movflags +faststart",
          "-r 30",
          "-c:a copy",
          "-shortest",
        ])
        .output(outputPath);
    });

    const videoBuffer = await fs.readFile(outputPath);
    if (videoBuffer.length > MAX_SIZE_BYTES) {
      throw new Error(
        `Video excede 100MB: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
      );
    }
    return videoBuffer;
  } finally {
    const allTempFiles = [...brollPaths, audioMixPath, sfxAudioPath, outputPath];
    if (faceIsTemp) allTempFiles.push(facePath);
    // Se a marca d'água foi removida, faceForEdl aponta para um temp diferente de facePath.
    if (faceForEdl && faceForEdl !== facePath) allTempFiles.push(faceForEdl);
    if (musicPath) allTempFiles.push(musicPath);
    await Promise.allSettled(
      allTempFiles.map((f) => fs.unlink(f).catch(() => {}))
    );
  }
}

// ============================================================
// M-54 — SFX SINTÉTICOS (doutrina @odanilogato): impacto no hook, whoosh nas
// trocas de cena/itens e riser curto antes do CTA. TUDO gerado via ffmpeg (sem
// assets externos) e mixado em volume BAIXO sobre o áudio final — não atrapalha
// a narração. LIGADO por padrão (default "on"); fallback gracioso: se o
// passe de SFX falhar por qualquer motivo, o reel sai com o áudio original.
// Desliga com REEL_SFX=off.
// ============================================================

/** SFX ligado? default ON (produção). Desliga com REEL_SFX=off. */
export function reelSfxEnabled(): boolean {
  return ["on", "1", "true", "yes"].includes(
    (process.env.REEL_SFX ?? "on").toLowerCase()
  );
}

/**
 * Deriva a timeline de SFX a partir dos segmentos de narração: os cortes são as
 * fronteiras ENTRE segmentos (troca de slide/item), o total é a soma das durações
 * e o início do CTA é o começo do ÚLTIMO segmento (a última cena = payoff/CTA).
 * PURA.
 */
export function sfxTimeline(segments: NarrationSegment[]): {
  cutsSec: number[];
  totalSec: number;
  ctaStartSec: number;
} {
  const cutsSec: number[] = [];
  let accMs = 0;
  let ctaStartMs = 0;
  for (let i = 0; i < segments.length; i++) {
    if (i > 0) cutsSec.push(accMs / 1000); // fronteira antes do segmento i
    if (i === segments.length - 1) ctaStartMs = accMs; // início do último
    accMs += segments[i].durationMs;
  }
  return {
    cutsSec,
    totalSec: accMs / 1000,
    ctaStartSec: ctaStartMs / 1000,
  };
}

/**
 * F1.B — versão da timeline de SFX para o TALKING-HEAD, derivada da EDL (blocos
 * contíguos `ThSegment`) em vez de NarrationSegment:
 *   - cutsSec     = `t0` de cada bloco com i>0 (as trocas de cena da EDL).
 *   - totalSec    = `t1` do ÚLTIMO bloco (duração total coberta pela EDL).
 *   - ctaStartSec = `t0` do ÚLTIMO bloco (a última cena = payoff/CTA → riser).
 * EDL vazia → tudo zero/[ ] (applyReelSfx degrada graciosamente). PURA.
 */
export function sfxTimelineFromEdl(segs: ThSegment[]): {
  cutsSec: number[];
  totalSec: number;
  ctaStartSec: number;
} {
  if (!Array.isArray(segs) || segs.length === 0) {
    return { cutsSec: [], totalSec: 0, ctaStartSec: 0 };
  }
  const cutsSec: number[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (i > 0) cutsSec.push(segs[i].t0);
  }
  const last = segs[segs.length - 1];
  return {
    cutsSec,
    totalSec: last.t1,
    ctaStartSec: last.t0,
  };
}

/** Volume do bed de SFX sobre a narração (baixo — não compete com a fala). */
const SFX_BED_VOLUME = 0.18;

/**
 * Constrói as fontes de SFX sintéticas (aevalsrc) posicionadas no tempo via
 * adelay. PURA — retorna { inputs, mix } para montar o complexFilter:
 *   - impacto (~0.2s): pulso grave de decaimento rápido no início (hook).
 *   - whoosh: ruído filtrado com envelope curto em cada troca de cena/item.
 *   - riser: sweep ascendente nos ~0.6s antes do CTA (último corte).
 *
 * @param cutsSec instantes (s) das trocas de cena/itens (>0 e < total).
 * @param totalSec duração total do áudio (s).
 * @param ctaStartSec início do bloco final/CTA (s) — base do riser.
 */
export function buildSfxLayers(
  cutsSec: number[],
  totalSec: number,
  ctaStartSec: number
): { sources: string[]; mixLabels: string[] } {
  const sources: string[] = [];
  const mixLabels: string[] = [];
  let idx = 0;

  // Impacto no hook (~0.2s): senoide grave 90Hz com decaimento exponencial.
  const impactLabel = `sfx${idx++}`;
  sources.push(
    `aevalsrc='sin(2*PI*90*t)*exp(-t*16)':d=0.5:s=44100,` +
      `adelay=200|200,volume=0.9[${impactLabel}]`
  );
  mixLabels.push(impactLabel);

  // Whoosh em cada corte: ruído branco filtrado (passa-banda) com envelope curto.
  for (const cut of cutsSec) {
    if (!Number.isFinite(cut) || cut <= 0.3 || cut >= totalSec - 0.2) continue;
    const delayMs = Math.round(cut * 1000);
    const label = `sfx${idx++}`;
    sources.push(
      `anoisesrc=d=0.35:c=white:a=0.5:r=44100,` +
        `highpass=f=600,lowpass=f=5000,` +
        `afade=t=in:st=0:d=0.08,afade=t=out:st=0.15:d=0.2,` +
        `aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=0.5[${label}]`
    );
    mixLabels.push(label);
  }

  // Riser antes do CTA: sweep ascendente de ~0.6s terminando no início do CTA.
  const riserDur = 0.6;
  const riserStart = Math.max(0.2, ctaStartSec - riserDur);
  if (riserStart < totalSec - 0.2) {
    const delayMs = Math.round(riserStart * 1000);
    const label = `sfx${idx++}`;
    sources.push(
      `aevalsrc='sin(2*PI*(300+700*t/0.6)*t)*(t/0.6)':d=${riserDur}:s=44100,` +
        `aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=0.4[${label}]`
    );
    mixLabels.push(label);
  }

  return { sources, mixLabels };
}

/**
 * Aplica os SFX sintéticos sobre o áudio mixado. Retorna o caminho do áudio com
 * SFX, ou o PRÓPRIO inputAudioPath se REEL_SFX=off ou em qualquer falha
 * (degradação graciosa — o reel nunca quebra por causa do SFX).
 */
export async function applyReelSfx(params: {
  inputAudioPath: string;
  outputAudioPath: string;
  cutsSec: number[];
  totalSec: number;
  ctaStartSec: number;
}): Promise<string> {
  const { inputAudioPath, outputAudioPath, cutsSec, totalSec, ctaStartSec } =
    params;
  if (!reelSfxEnabled()) return inputAudioPath;

  try {
    const { sources, mixLabels } = buildSfxLayers(
      cutsSec,
      totalSec,
      ctaStartSec
    );
    if (mixLabels.length === 0) return inputAudioPath;

    // [0:a] = áudio original; aevalsrc/anoisesrc não são inputs reais (geram em
    // filtro), então o único input do ffmpeg é o áudio mixado.
    const sfxBedInputs = mixLabels.map((l) => `[${l}]`).join("");
    const filter = [
      ...sources,
      `${sfxBedInputs}amix=inputs=${mixLabels.length}:duration=longest:normalize=0[bed]`,
      `[bed]volume=${SFX_BED_VOLUME}[bedlow]`,
      // normalize=0: amix soma as entradas SEM dividir por 2 — a NARRAÇÃO fica
      // no nível cheio (sem o ~6 dB de atenuação que o normalize=1 padrão causa)
      // e o leito de SFX (já baixo em SFX_BED_VOLUME) só SOMA por baixo. O
      // alimiter segura picos coincidentes (voz+SFX) sem clipar.
      `[0:a][bedlow]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,` +
        `alimiter=limit=0.98,` +
        `aformat=sample_rates=44100:channel_layouts=stereo[outsfx]`,
    ];

    await runFfmpeg((cmd) =>
      cmd
        .input(inputAudioPath)
        .complexFilter(filter)
        .outputOptions(["-map [outsfx]", "-c:a aac", "-b:a 192k"])
        .output(outputAudioPath)
    );
    return outputAudioPath;
  } catch (err) {
    console.warn(
      `[video-builder] SFX falhou (reel sai sem SFX): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return inputAudioPath;
  }
}

/**
 * Retorna as dimensões reais (width × height) do primeiro stream de vídeo via
 * ffprobe. Rejeita se o probe falhar ou nenhum stream de vídeo for encontrado.
 */
export function probeVideoDimensions(
  filePath: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    ffmpegLib.ffprobe(filePath, (err, data) => {
      if (err) {
        reject(new Error(`ffprobe dimensões falhou: ${err.message}`));
        return;
      }
      const videoStream = data?.streams?.find(
        (s) => s.codec_type === "video" && s.width && s.height
      );
      if (!videoStream || !videoStream.width || !videoStream.height) {
        reject(
          new Error(`ffprobe: stream de vídeo com dimensões não encontrado em ${filePath}`)
        );
        return;
      }
      resolve({ width: videoStream.width, height: videoStream.height });
    });
  });
}

/** Mede a duração (segundos) de uma mídia via ffprobe (fluent-ffmpeg). */
function probeDurationSec(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpegLib.ffprobe(filePath, (err, data) => {
      if (err) {
        reject(new Error(`ffprobe falhou: ${err.message}`));
        return;
      }
      const d = data?.format?.duration;
      resolve(typeof d === "number" ? d : Number(d));
    });
  });
}

// ============================================================
// REMOÇÃO DE MARCA D'ÁGUA DE CANTO (Flow ✦ watermark)
//
// O Google Flow coloca um logo "✦" no CANTO INFERIOR DIREITO dos clipes
// de avatar gerados. Esta seção provê:
//   - buildCornerLogoFilter  — PURA; calcula filtro ffmpeg sem tocar em disco.
//   - flowWatermarkEnabled   — lê FLOW_WATERMARK_REMOVAL env (default "off").
//   - flowWatermarkFilter    — monta o filtro com as configurações de env.
//
// IMPORTANTE: a posição é FIXA e deve ser calibrada com um clipe real usando
// o harness _watermark-calib.harness.test.ts antes de ligar em produção.
// O ffmpeg NÃO detecta o logo automaticamente.
//
// Integração gated: ligado em buildTalkingHeadVideo somente quando
// FLOW_WATERMARK_REMOVAL=on. Degradação graciosa: qualquer falha na
// aplicação do filtro é ignorada e o clipe original é usado.
// ============================================================

/** Região fracionária que delimita a área de remoção (0-1 relativo ao frame). */
export interface WatermarkRegion {
  /** Fração X do canto esquerdo da caixa (ex.: 0.80 = 80% da largura). */
  xFrac: number;
  /** Fração Y do topo da caixa (ex.: 0.86 = 86% da altura). */
  yFrac: number;
  /** Fração da largura da caixa (ex.: 0.19 = 19% da largura do frame). */
  wFrac: number;
  /** Fração da altura da caixa (ex.: 0.13 = 13% da altura do frame). */
  hFrac: number;
}

/** Métodos de remoção suportados. */
export type WatermarkMethod = "delogo" | "blur" | "box";

/**
 * Defaults calibrados no clipe real do fundador (720×1280):
 * caixa 554/1102/96/104 → frações independentes de resolução.
 * Válidos também em 1080×1920 e qualquer resolução 9:16.
 */
const FLOW_WATERMARK_REGION_DEFAULT: WatermarkRegion = {
  xFrac: 0.769,
  yFrac: 0.861,
  wFrac: 0.133,
  hFrac: 0.081,
};

/**
 * Calcula o filtro ffmpeg para remover/cobrir o logo de canto.
 * PURA — não acessa disco, env ou ffmpeg.
 *
 * Comportamento por method:
 *   "delogo" — usa o filtro nativo delogo do ffmpeg. IMPORTANTE: o delogo
 *     precisa de pixels EXTERNOS à caixa para reconstruir a imagem, portanto
 *     a caixa NÃO pode tocar a borda do frame. Se a região calculada encostar
 *     na borda direita ou inferior, ela é recuada 2px automaticamente. Atenção:
 *     se o logo estiver realmente na borda extrema (x+w = width), o delogo pode
 *     produzir artefatos — prefira "blur" ou "box" nesses casos.
 *   "blur" — recorta a região, aplica boxblur e sobrepõe de volta via
 *     filter_complex. É o método mais robusto quando a mão do apresentador
 *     passa sobre o logo (o blur não cria borda dura).
 *   "box" — preenche a caixa com preto sólido via drawbox. Mais simples e
 *     rápido, mas deixa uma caixa preta visível.
 *
 * @param width    Largura do frame em pixels.
 * @param height   Altura do frame em pixels.
 * @param region   Frações relativas da caixa (padrão = Flow ✦ inferior-direito).
 * @param method   Método de remoção (padrão = "delogo").
 * @returns        String de filtro ffmpeg pronta para uso em -vf ou complexFilter.
 */
export function buildCornerLogoFilter(
  width: number,
  height: number,
  region: WatermarkRegion = FLOW_WATERMARK_REGION_DEFAULT,
  method: WatermarkMethod = "delogo"
): string {
  // Converter frações para pixels inteiros.
  let x = Math.round(region.xFrac * width);
  let y = Math.round(region.yFrac * height);
  let w = Math.round(region.wFrac * width);
  let h = Math.round(region.hFrac * height);

  // Clamp: caixa deve estar dentro do frame.
  x = Math.max(0, Math.min(x, width - 1));
  y = Math.max(0, Math.min(y, height - 1));
  w = Math.max(1, Math.min(w, width - x));
  h = Math.max(1, Math.min(h, height - y));

  if (method === "delogo") {
    // delogo precisa de banda externa: recuar 2px da borda direita/inferior.
    // Sem essa margem, o ffmpeg reporta erro "Cannot read information outside
    // the image" quando x+w == width ou y+h == height.
    const rightEdge = x + w;
    const bottomEdge = y + h;
    if (rightEdge >= width) {
      const excess = rightEdge - (width - 2);
      x = Math.max(0, x - excess);
      w = Math.min(w, width - x - 2);
    }
    if (bottomEdge >= height) {
      const excess = bottomEdge - (height - 2);
      y = Math.max(0, y - excess);
      h = Math.min(h, height - y - 2);
    }
    return `delogo=x=${x}:y=${y}:w=${w}:h=${h}`;
  }

  if (method === "box") {
    return `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=black@1:t=fill`;
  }

  // method === "blur" (default): recorta a região, borra e sobrepõe de volta.
  // Retorna a string de filter_complex com label de saída [wm_out].
  // O chamador deve usar .complexFilter([filter]) e mapear [wm_out] na saída.
  return `[0:v]crop=${w}:${h}:${x}:${y},boxblur=12:2[wm_blur];[0:v][wm_blur]overlay=${x}:${y}[wm_out]`;
}

/** Remoção de marca d'água ligada? Lê FLOW_WATERMARK_REMOVAL (default "off"). */
export function flowWatermarkEnabled(): boolean {
  return ["on", "1", "true", "yes"].includes(
    (process.env.FLOW_WATERMARK_REMOVAL ?? "off").toLowerCase()
  );
}

/**
 * Monta o filtro de remoção de marca d'água a partir das envs de configuração.
 * Lê:
 *   FLOW_WATERMARK_METHOD  — "delogo" | "blur" | "box" (default "delogo")
 *   FLOW_WATERMARK_XFRAC   — fração X (default 0.769)
 *   FLOW_WATERMARK_YFRAC   — fração Y (default 0.861)
 *   FLOW_WATERMARK_WFRAC   — fração largura (default 0.133)
 *   FLOW_WATERMARK_HFRAC   — fração altura (default 0.081)
 *
 * Retorna null se FLOW_WATERMARK_REMOVAL não estiver ligado.
 */
export function flowWatermarkFilter(
  width: number,
  height: number
): { method: WatermarkMethod; filter: string } | null {
  if (!flowWatermarkEnabled()) return null;

  const method = (
    process.env.FLOW_WATERMARK_METHOD ?? "delogo"
  ).toLowerCase() as WatermarkMethod;
  const safeMethod: WatermarkMethod =
    method === "blur" || method === "box" ? method : "delogo";

  const region: WatermarkRegion = {
    xFrac: parseFloat(process.env.FLOW_WATERMARK_XFRAC ?? "0.769"),
    yFrac: parseFloat(process.env.FLOW_WATERMARK_YFRAC ?? "0.861"),
    wFrac: parseFloat(process.env.FLOW_WATERMARK_WFRAC ?? "0.133"),
    hFrac: parseFloat(process.env.FLOW_WATERMARK_HFRAC ?? "0.081"),
  };

  return {
    method: safeMethod,
    filter: buildCornerLogoFilter(width, height, region, safeMethod),
  };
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
