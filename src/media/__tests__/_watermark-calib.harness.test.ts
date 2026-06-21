/**
 * Harness de CALIBRAÇÃO para a remoção de marca d'água do Google Flow (✦).
 *
 * NÃO é um teste de unidade. É uma ferramenta de inspeção visual: dado um
 * clipe MP4 de amostra, gera frames antes/depois para cada método (delogo,
 * blur, box) + um frame com o retângulo verde do show=1 do delogo para
 * confirmar visualmente se a caixa cobre o logo ✦.
 *
 * -----------------------------------------------------------------------
 * COMO USAR quando o vídeo real do Flow chegar:
 *
 *   1. Salve o MP4 em qualquer pasta acessível.
 *   2. Rode (excluído do `npm test`; PowerShell):
 *        $env:WM_SAMPLE="C:/caminho/para/clip.mp4"; npx vitest run --config vitest.harness.config.ts src/media/__tests__/_watermark-calib.harness.test.ts
 *   3. Abra as imagens geradas em C:/Users/Rodrigo Felix/Desktop/reel-teste/:
 *        wm_check.png   — retângulo verde (delogo show=1) sobre o frame
 *        wm_before.png  — frame original (sem remoção)
 *        wm_blur.png    — frame com method=blur
 *        wm_box.png     — frame com method=box
 *        wm_delogo.png  — frame com method=delogo (pode ter artefato se logo na borda)
 *   4. Ajuste FLOW_WATERMARK_XFRAC / YFRAC / WFRAC / HFRAC até a caixa cobrir
 *      o ✦ sem cortar conteúdo. O método recomendado é "blur" (robusto com mão
 *      passando sobre o logo).
 *
 * -----------------------------------------------------------------------
 * PRÉ-REQUISITO:
 *   - Env WM_SAMPLE com caminho absoluto para um MP4 do Flow.
 *   - ffmpeg disponível no PATH (ou FFMPEG_PATH setado).
 *   - Pasta C:/Users/Rodrigo Felix/Desktop/reel-teste/ deve existir.
 *
 * Se WM_SAMPLE não estiver setado, o teste faz SKIP limpo (não falha).
 * O harness é ignorado no CI (sem WM_SAMPLE → skip automático).
 */

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "child_process";
import path from "path";
import fs from "fs";
import { buildCornerLogoFilter, type WatermarkRegion, type WatermarkMethod } from "../video-builder.js";

// -----------------------------------------------------------------------
// Configuração
// -----------------------------------------------------------------------

const WM_SAMPLE = process.env.WM_SAMPLE ?? "";
const OUT_DIR = "C:/Users/Rodrigo Felix/Desktop/reel-teste";

// Dimensões esperadas do clipe do Flow (9:16, 1080x1920).
const CLIP_W = 1080;
const CLIP_H = 1920;

// Região atual para calibrar (ajuste até cobrir o ✦).
const CALIB_REGION: WatermarkRegion = {
  xFrac: parseFloat(process.env.FLOW_WATERMARK_XFRAC ?? "0.80"),
  yFrac: parseFloat(process.env.FLOW_WATERMARK_YFRAC ?? "0.86"),
  wFrac: parseFloat(process.env.FLOW_WATERMARK_WFRAC ?? "0.19"),
  hFrac: parseFloat(process.env.FLOW_WATERMARK_HFRAC ?? "0.13"),
};

// Instante do frame a extrair para a inspeção visual (segundos).
const FRAME_SEC = parseFloat(process.env.WM_FRAME_SEC ?? "1.0");

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

/** Resolve o executável ffmpeg (respeita FFMPEG_PATH). */
function ffmpegBin(): string {
  return process.env.FFMPEG_PATH ?? "ffmpeg";
}

function runFfmpeg(args: string[]): void {
  try {
    execFileSync(ffmpegBin(), args, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e: unknown) {
    // ffmpeg pode retornar exit-code != 0 mesmo tendo gravado o arquivo.
    // Não relançar: o teste vai verificar se o arquivo existir.
    void e;
  }
}

/** Extrai um único frame do vídeo em `sec` segundos e grava como PNG. */
function extractFrame(inputPath: string, outPng: string, sec: number): void {
  runFfmpeg([
    "-y",
    "-ss", String(sec),
    "-i", inputPath,
    "-vframes", "1",
    "-q:v", "2",
    outPng,
  ]);
}

/**
 * Extrai um frame com o filtro de remoção aplicado via ffmpeg.
 * Para blur, usa filter_complex (-lavfi); para box/delogo usa -vf simples.
 */
function extractFrameFiltered(
  inputPath: string,
  outPng: string,
  sec: number,
  method: WatermarkMethod
): void {
  const filter = buildCornerLogoFilter(CLIP_W, CLIP_H, CALIB_REGION, method);

  if (method === "blur") {
    // blur usa filter_complex com [wm_out] como saída.
    runFfmpeg([
      "-y",
      "-ss", String(sec),
      "-i", inputPath,
      "-lavfi", filter,
      "-map", "[wm_out]",
      "-vframes", "1",
      "-q:v", "2",
      outPng,
    ]);
  } else {
    // delogo e box: filtro simples de vídeo.
    runFfmpeg([
      "-y",
      "-ss", String(sec),
      "-i", inputPath,
      "-vf", filter,
      "-vframes", "1",
      "-q:v", "2",
      outPng,
    ]);
  }
}

/**
 * Extrai um frame com delogo show=1 (retângulo verde) para confirmar
 * que a caixa cobre o logo antes de remover.
 */
function extractFrameDelogoShow(
  inputPath: string,
  outPng: string,
  sec: number
): void {
  const x = Math.round(CALIB_REGION.xFrac * CLIP_W);
  const y = Math.round(CALIB_REGION.yFrac * CLIP_H);
  const w = Math.round(CALIB_REGION.wFrac * CLIP_W);
  const h = Math.round(CALIB_REGION.hFrac * CLIP_H);
  const showFilter = `delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=1`;
  runFfmpeg([
    "-y",
    "-ss", String(sec),
    "-i", inputPath,
    "-vf", showFilter,
    "-vframes", "1",
    "-q:v", "2",
    outPng,
  ]);
}

// -----------------------------------------------------------------------
// Guard: skip se WM_SAMPLE não estiver setado
// -----------------------------------------------------------------------

const HAS_SAMPLE = WM_SAMPLE.length > 0 && fs.existsSync(WM_SAMPLE);

// -----------------------------------------------------------------------
// Setup: gera os frames de calibração
// -----------------------------------------------------------------------

let checkPng = "";
let beforePng = "";
let blurPng = "";
let boxPng = "";
let delogoPng = "";

beforeAll(() => {
  if (!HAS_SAMPLE) return; // skip

  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }

  checkPng  = path.join(OUT_DIR, "wm_check.png");
  beforePng = path.join(OUT_DIR, "wm_before.png");
  blurPng   = path.join(OUT_DIR, "wm_blur.png");
  boxPng    = path.join(OUT_DIR, "wm_box.png");
  delogoPng = path.join(OUT_DIR, "wm_delogo.png");

  console.log(`\n[watermark-calib] Clipe de amostra: ${WM_SAMPLE}`);
  console.log(`[watermark-calib] Região calibrada: xFrac=${CALIB_REGION.xFrac} yFrac=${CALIB_REGION.yFrac} wFrac=${CALIB_REGION.wFrac} hFrac=${CALIB_REGION.hFrac}`);
  console.log(`[watermark-calib] Frame extraído em t=${FRAME_SEC}s\n`);

  // (a) Retângulo verde para confirmar a cobertura.
  extractFrameDelogoShow(WM_SAMPLE, checkPng, FRAME_SEC);

  // (b) Frame original (antes).
  extractFrame(WM_SAMPLE, beforePng, FRAME_SEC);

  // (c) Cada método.
  extractFrameFiltered(WM_SAMPLE, blurPng,   FRAME_SEC, "blur");
  extractFrameFiltered(WM_SAMPLE, boxPng,    FRAME_SEC, "box");
  extractFrameFiltered(WM_SAMPLE, delogoPng, FRAME_SEC, "delogo");

  console.log("[watermark-calib] Frames gerados em " + OUT_DIR + ":");
  console.log("  wm_check.png   — retângulo verde (delogo show=1) — confirme que cobre o ✦");
  console.log("  wm_before.png  — frame ANTES (original)");
  console.log("  wm_blur.png    — frame DEPOIS com method=blur  (recomendado: robusto)");
  console.log("  wm_box.png     — frame DEPOIS com method=box   (caixa preta visível)");
  console.log("  wm_delogo.png  — frame DEPOIS com method=delogo (pode ter artefato na borda)");
  console.log("\nSe a caixa não cobrir o ✦, ajuste FLOW_WATERMARK_XFRAC/YFRAC/WFRAC/HFRAC e re-execute.");
}, 60_000);

// -----------------------------------------------------------------------
// Asserts
// -----------------------------------------------------------------------

describe("harness de calibração da marca d'água do Flow ✦", () => {
  it("skip quando WM_SAMPLE não está setado ou arquivo não existe", () => {
    if (HAS_SAMPLE) {
      // Quando o sample está presente, o teste "passa" trivialmente para não
      // bloquear o suite — os resultados são inspecionados visualmente.
      expect(HAS_SAMPLE).toBe(true);
    } else {
      // Skip explícito: teste é informacional, não bloqueante.
      console.log(
        "[watermark-calib] WM_SAMPLE não setado ou arquivo ausente — teste ignorado.\n" +
        "Para calibrar: WM_SAMPLE=<caminho/clip.mp4> npx vitest run src/media/__tests__/_watermark-calib.harness.test.ts"
      );
      expect(true).toBe(true); // skip gracioso
    }
  });

  it("wm_check.png existe (retângulo de verificação gerado)", () => {
    if (!HAS_SAMPLE) return;
    expect(fs.existsSync(checkPng)).toBe(true);
  });

  it("wm_before.png existe (frame original extraído)", () => {
    if (!HAS_SAMPLE) return;
    expect(fs.existsSync(beforePng)).toBe(true);
  });

  it("wm_blur.png existe (method blur aplicado)", () => {
    if (!HAS_SAMPLE) return;
    expect(fs.existsSync(blurPng)).toBe(true);
  });

  it("wm_box.png existe (method box aplicado)", () => {
    if (!HAS_SAMPLE) return;
    expect(fs.existsSync(boxPng)).toBe(true);
  });

  it("wm_delogo.png existe (method delogo aplicado)", () => {
    if (!HAS_SAMPLE) return;
    expect(fs.existsSync(delogoPng)).toBe(true);
  });
});
