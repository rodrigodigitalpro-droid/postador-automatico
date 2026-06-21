/**
 * Harness de render SFX (M-54) — roda o motor REAL com REEL_SFX=on.
 * Não é teste unitário: valida que o passe de SFX roda sem fallback
 * e que o áudio de saída está presente e com duração correta.
 *
 * Pré-requisito: C:\Users\Rodrigo Felix\Desktop\reel-teste\doutrina_check_reel.mp4
 *
 * Uso (excluído do `npm test`; rode sob demanda):
 *   npm run test:harness   # todos os harness
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_sfx-render.harness.test.ts
 */

// IMPORTANTE: setar ANTES de qualquer import do módulo
process.env.REEL_SFX = "on";

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "child_process";
import path from "path";
import os from "os";
import fs from "fs";
import { randomUUID } from "crypto";
import { sfxTimeline, applyReelSfx } from "../video-builder.js";
import type { NarrationSegment } from "../tts-generator.js";

// ----------------------------------------------------------------
// Paths
// ----------------------------------------------------------------
const REEL_DIR = "C:/Users/Rodrigo Felix/Desktop/reel-teste";
const SRC_MP4 = path.join(REEL_DIR, "doutrina_check_reel.mp4");
const OUT_MP4 = path.join(REEL_DIR, "doutrina_check_reel_SFX.mp4");
const SPEC_BEFORE = path.join(REEL_DIR, "sfx_before.png");
const SPEC_AFTER = path.join(REEL_DIR, "sfx_after.png");

// Segmentos representativos (soma ≈ 17.67s; último = CTA)
const SEGMENTS: NarrationSegment[] = [
  { text: "hook", audioBuffer: Buffer.alloc(0), durationMs: 2500 },
  { text: "ponto 1", audioBuffer: Buffer.alloc(0), durationMs: 3500 },
  { text: "ponto 2", audioBuffer: Buffer.alloc(0), durationMs: 3500 },
  { text: "ponto 3", audioBuffer: Buffer.alloc(0), durationMs: 4000 },
  { text: "cta", audioBuffer: Buffer.alloc(0), durationMs: 4170 },
];

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------
function ffmpeg(...args: string[]): string {
  return execFileSync("ffmpeg", args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}

function ffprobe(...args: string[]): string {
  try {
    return execFileSync("ffprobe", args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e: unknown) {
    // ffprobe escreve para stderr — capturar o stderr do erro
    if (e && typeof e === "object" && "stderr" in e) {
      return String((e as { stderr: unknown }).stderr);
    }
    return String(e);
  }
}

function volumeDetect(filePath: string): { mean: string; max: string } {
  // ffmpeg volumedetect escreve para stderr
  let out = "";
  try {
    execFileSync(
      "ffmpeg",
      ["-i", filePath, "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    );
  } catch (e: unknown) {
    if (e && typeof e === "object" && "stderr" in e) {
      out = String((e as { stderr: unknown }).stderr);
    }
  }
  const mean = out.match(/mean_volume:\s*([-\d.]+\s*dB)/)?.[1] ?? "n/a";
  const max = out.match(/max_volume:\s*([-\d.]+\s*dB)/)?.[1] ?? "n/a";
  return { mean, max };
}

function probeDuration(filePath: string): number {
  const out = ffprobe(
    "-v", "quiet",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath
  );
  return parseFloat(out.trim());
}

function hasAudioStream(filePath: string): boolean {
  const out = ffprobe(
    "-v", "quiet",
    "-select_streams", "a",
    "-show_entries", "stream=codec_type",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath
  );
  return out.trim().toLowerCase().includes("audio");
}

// ----------------------------------------------------------------
// Setup: extrair áudio do MP4 original, aplicar SFX, muxar de volta
// ----------------------------------------------------------------
const TMP_DIR = os.tmpdir();
const JOB_ID = randomUUID().slice(0, 8);
const AUDIO_IN = path.join(TMP_DIR, `sfx-harness-in-${JOB_ID}.aac`);
const AUDIO_OUT = path.join(TMP_DIR, `sfx-harness-out-${JOB_ID}.aac`);

let returnedPath = "";

beforeAll(async () => {
  // 1. Extrair áudio do reel original
  try {
    ffmpeg(
      "-y",
      "-i", SRC_MP4,
      "-vn",
      "-c:a", "aac",
      "-b:a", "192k",
      AUDIO_IN
    );
  } catch (e: unknown) {
    // ffmpeg retorna exit code != 0 mas pode ter gerado o arquivo; ignorar se existir
    if (!fs.existsSync(AUDIO_IN)) throw e;
  }

  // 2. Derivar timeline de SFX
  const { cutsSec, totalSec, ctaStartSec } = sfxTimeline(SEGMENTS);

  console.log("\n=== timeline SFX ===");
  console.log(`cutsSec: [${cutsSec.join(", ")}]`);
  console.log(`totalSec: ${totalSec}`);
  console.log(`ctaStartSec: ${ctaStartSec}`);

  // 3. Volume ANTES
  const before = volumeDetect(AUDIO_IN);
  console.log(`\n=== volume ANTES ===`);
  console.log(`mean_volume: ${before.mean}`);
  console.log(`max_volume:  ${before.max}`);

  // 4. Aplicar SFX sobre o áudio extraído
  returnedPath = await applyReelSfx({
    inputAudioPath: AUDIO_IN,
    outputAudioPath: AUDIO_OUT,
    cutsSec,
    totalSec,
    ctaStartSec,
  });

  // 5. Volume DEPOIS
  const after = volumeDetect(returnedPath);
  console.log(`\n=== volume DEPOIS (${returnedPath === AUDIO_IN ? "FALLBACK — SFX não rodou" : "SFX aplicado"}) ===`);
  console.log(`mean_volume: ${after.mean}`);
  console.log(`max_volume:  ${after.max}`);

  // 6. Mux vídeo + áudio com SFX → doutrina_check_reel_SFX.mp4
  try {
    ffmpeg(
      "-y",
      "-i", SRC_MP4,
      "-i", returnedPath,
      "-c:v", "copy",
      "-c:a", "aac",
      "-b:a", "192k",
      "-map", "0:v:0",
      "-map", "1:a:0",
      "-shortest",
      OUT_MP4
    );
  } catch (e: unknown) {
    if (!fs.existsSync(OUT_MP4)) throw e;
  }

  // 7. Espectrogramas: before (áudio original) e after (com SFX)
  try {
    ffmpeg(
      "-y",
      "-i", AUDIO_IN,
      "-lavfi", "showspectrumpic=size=1280x480:legend=1",
      SPEC_BEFORE
    );
  } catch (_) { /* se falhar, não bloqueia os asserts */ }

  try {
    ffmpeg(
      "-y",
      "-i", returnedPath,
      "-lavfi", "showspectrumpic=size=1280x480:legend=1",
      SPEC_AFTER
    );
  } catch (_) { /* se falhar, não bloqueia os asserts */ }

  console.log(`\n=== arquivos gerados ===`);
  console.log(`MP4 com SFX:      ${OUT_MP4}`);
  console.log(`espectro (antes): ${SPEC_BEFORE}`);
  console.log(`espectro (depois): ${SPEC_AFTER}`);
}, 120_000);

// ----------------------------------------------------------------
// Asserts
// ----------------------------------------------------------------
describe("harness SFX render (M-54)", () => {
  it("applyReelSfx retornou caminho DIFERENTE do input (SFX não caiu no fallback)", () => {
    expect(returnedPath).not.toBe(AUDIO_IN);
    expect(returnedPath).toBe(AUDIO_OUT);
  });

  it("doutrina_check_reel_SFX.mp4 existe no diretório de saída", () => {
    expect(fs.existsSync(OUT_MP4)).toBe(true);
  });

  it("MP4 de saída possui stream de áudio", () => {
    expect(hasAudioStream(OUT_MP4)).toBe(true);
  });

  it("duração do MP4 de saída é ≈ 17.6s (±0.5s)", () => {
    const dur = probeDuration(OUT_MP4);
    expect(dur).toBeGreaterThan(17.1);
    expect(dur).toBeLessThan(18.1);
  });
});
