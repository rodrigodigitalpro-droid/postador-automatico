/**
 * M-80 — RENDER de PREVIEW do avatar real do fundador pelo editor talking-head,
 * com as melhorias (split dominante + legenda branca/keyword colorido + ✦ removida
 * + hook + SFX + Ken Burns), OFFLINE (palavras reais via whisper, sem Gemini).
 *
 * Entradas (env):
 *   TH_SAMPLE = MP4 do avatar (vertical 9:16, com áudio).
 *   TH_WORDS  = JSON [{word,start,end}] (faster-whisper word-timestamps).
 * B-roll: Desktop/reel-teste/avatar-broll/*.png (UI das ferramentas) → fallback broll/.
 * Saída: Desktop/reel-teste/avatar_preview.mp4 + frames av_preview_*.png.
 *
 * Uso: TH_SAMPLE=... TH_WORDS=... npx vitest run --config vitest.harness.config.ts \
 *        src/media/__tests__/_avatar-preview.harness.test.ts
 */
process.env.REEL_SFX = process.env.REEL_SFX ?? "on";
process.env.FLOW_WATERMARK_REMOVAL = process.env.FLOW_WATERMARK_REMOVAL ?? "on";
process.env.CAPTION_KEYWORD_HIGHLIGHT = process.env.CAPTION_KEYWORD_HIGHLIGHT ?? "on";
process.env.TH_CAPTION_COLOR = process.env.TH_CAPTION_COLOR ?? "white";

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
import {
  buildTalkingHeadVideo,
  planTalkingHeadEdl,
  hookFraseFromWords,
  type TranscribedWord,
} from "../video-builder.js";

const SAMPLE = process.env.TH_SAMPLE || "";
const WORDS_JSON = process.env.TH_WORDS || "";
const REEL_DIR = "C:/Users/Rodrigo Felix/Desktop/reel-teste";
const OUT = path.join(REEL_DIR, "avatar_preview.mp4");

function brollFiles(): string[] {
  for (const d of [path.join(REEL_DIR, "avatar-broll"), path.join(REEL_DIR, "broll")]) {
    if (fs.existsSync(d)) {
      const pngs = fs
        .readdirSync(d)
        .filter((f) => f.toLowerCase().endsWith(".png"))
        .map((f) => path.join(d, f))
        .sort();
      if (pngs.length) return pngs;
    }
  }
  return [];
}

function probeDuration(p: string): number {
  try {
    const out = execFileSync(
      "ffprobe",
      ["-v", "quiet", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", p],
      { encoding: "utf8" }
    );
    return parseFloat(out.trim());
  } catch {
    return NaN;
  }
}

let rendered = false;
let err = "";
let outDur = 0;
let srcDur = 0;

beforeAll(async () => {
  if (!SAMPLE || !fs.existsSync(SAMPLE) || !WORDS_JSON || !fs.existsSync(WORDS_JSON)) {
    console.warn("[avatar-preview] TH_SAMPLE/TH_WORDS ausentes — pulando.");
    return;
  }
  srcDur = probeDuration(SAMPLE);
  const words = JSON.parse(fs.readFileSync(WORDS_JSON, "utf8")) as TranscribedWord[];
  const brolls = brollFiles();
  const edl = planTalkingHeadEdl(words, srcDur, brolls.length);
  const splitN = edl.filter((s) => s.mode === "split").length;
  console.log(
    `\n=== avatar preview ===\nclipe: ${srcDur.toFixed(1)}s | palavras: ${words.length} | b-roll: ${brolls.length} (${brolls
      .map((b) => path.basename(b))
      .join(", ")})\nEDL: ${edl.length} blocos, ${splitN} split | hook: "${hookFraseFromWords(words)}"`
  );

  try {
    const out = await buildTalkingHeadVideo({
      faceVideoBuffer: fs.readFileSync(SAMPLE),
      brollBuffers: brolls.map((p) => fs.readFileSync(p)),
      words,
      jobId: randomUUID().slice(0, 8),
      hookFrase: hookFraseFromWords(words),
    });
    fs.writeFileSync(OUT, out);
    rendered = true;
    outDur = probeDuration(OUT);
    console.log(`render OK → ${OUT}\nduração: ${outDur.toFixed(2)}s | drift: ${(outDur - srcDur).toFixed(3)}s`);
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
    console.error(`render FALHOU: ${err}`);
  }
}, 600_000);

describe("M-80 avatar preview render", () => {
  it("renderizou sem erro", () => {
    if (!SAMPLE) return;
    expect(err, err).toBe("");
    expect(rendered).toBe(true);
  });
  it("sem drift (±0.4s)", () => {
    if (!rendered) return;
    expect(Math.abs(outDur - srcDur)).toBeLessThanOrEqual(0.4);
  });
});
