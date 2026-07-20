/**
 * HARNESS (manual, fora do npm test) — PROVA VISUAL do "reel modo tweet" (M-111).
 *
 * Exercita o pipeline REAL ponta-a-ponta com um clipe FAKE (não usa rede):
 *   1. gera um clipe fake com ffmpeg (testsrc 8s, 16:9 pra provar o letterbox,
 *      + tom de áudio senoidal como "áudio original");
 *   2. renderiza o overlay do tweet via generate_image.py (modo tweet_overlay)
 *      com um avatar fake e uma frase PT-BR realista;
 *   3. monta o MP4 pelo builder REAL (src/media/tweet-reel-builder.ts);
 *   4. salva o MP4 + 3 frames PNG em _proofs_m111/ pro orquestrador VER.
 *
 * Rode:
 *   npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_tweetreel-m111.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildTweetReel } from "../tweet-reel-builder.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const PROOFS = path.join(ROOT, "_proofs_m111");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const PY = process.env.PYTHON_BIN || "python";

function ensureDir(p: string) {
  fs.mkdirSync(p, { recursive: true });
}

/** Clipe fake 1280x720 (paisagem, como um vídeo real) + tom de áudio senoidal. */
function makeFakeClip(out: string, seconds: number) {
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=1280x720:rate=30:duration=${seconds}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${seconds}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      out,
    ],
    { stdio: "pipe" }
  );
}

/** Avatar fake (círculos coloridos da marca) salvo como PNG. */
function makeFakeAvatar(out: string) {
  const script = `
from PIL import Image, ImageDraw
im = Image.new('RGB', (240, 240), (18, 22, 30))
d = ImageDraw.Draw(im)
d.ellipse([20, 20, 220, 220], fill=(34, 211, 238))
d.ellipse([70, 70, 170, 170], fill=(124, 92, 255))
im.save(${JSON.stringify(out)})
`;
  const r = spawnSync(PY, ["-c", script], { encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`avatar fake falhou: ${r.stderr}`);
}

/** Renderiza o overlay do tweet via generate_image.py (modo tweet_overlay). */
function renderOverlay(args: Record<string, unknown>): Buffer {
  const script = path.join(ROOT, "src", "python", "generate_image.py");
  const r = spawnSync(PY, [script, JSON.stringify(args)], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(`overlay falhou: ${r.stderr?.toString()}`);
  }
  const b64 = r.stdout.toString("utf-8").trim();
  expect(b64.length, "overlay base64 não pode ser vazio").toBeGreaterThan(1000);
  return Buffer.from(b64, "base64");
}

/** Extrai 3 frames do MP4 (início, meio, fim) como PNG pro dossiê. */
function extractFrames(mp4: string, prefix: string) {
  for (const [name, ts] of [
    ["a_inicio", "0.5"],
    ["b_meio", "3.5"],
    ["c_fim", "6.5"],
  ] as const) {
    execFileSync(
      FFMPEG,
      ["-y", "-ss", ts, "-i", mp4, "-frames:v", "1", `${prefix}_${name}.png`],
      { stdio: "pipe" }
    );
  }
}

describe("tweet-reel (M-111) — prova visual", () => {
  it("monta o reel modo tweet com card + frase + clipe letterboxed", async () => {
    ensureDir(PROOFS);

    const tmp = path.join(os.tmpdir(), "tweetreel-proof");
    fs.rmSync(tmp, { recursive: true, force: true });
    ensureDir(tmp);

    // 1) clipe fake (paisagem 16:9, pra provar o letterbox) + áudio.
    const clip = path.join(tmp, "clip.mp4");
    makeFakeClip(clip, 8);
    expect(fs.statSync(clip).size).toBeGreaterThan(10_000);

    // 2) overlay do tweet (avatar fake + frase realista PT-BR).
    const avatar = path.join(tmp, "avatar.png");
    makeFakeAvatar(avatar);
    const overlayPng = renderOverlay({
      tweet_overlay: true,
      width: 1080,
      height: 1920,
      niche: "inteligência artificial",
      author_name: "Rodrigo Felix",
      instagram_handle: "inteligenciafelix",
      avatar_path: avatar,
      phrase:
        "Enquanto todo mundo discute se a IA vai roubar empregos, quem aprende a usar já está anos na frente.",
      show_read_caption: true,
      tweet_card: true,
    });
    fs.writeFileSync(path.join(PROOFS, "overlay_rgba.png"), overlayPng);

    // 3) monta o reel pelo builder REAL (áudio embutido no clipe).
    // M-164 — o builder devolve {buffer, trimmed, ...} (aviso de corte).
    const { buffer: mp4 } = await buildTweetReel({
      videoPath: clip,
      overlayPng,
      jobId: "proof-m111",
    });
    const outMp4 = path.join(PROOFS, "tweet_reel.mp4");
    fs.writeFileSync(outMp4, mp4);
    expect(fs.statSync(outMp4).size).toBeGreaterThan(50_000);

    // 4) 3 frames de inspeção.
    extractFrames(outMp4, path.join(PROOFS, "frame"));

    fs.rmSync(tmp, { recursive: true, force: true });
  }, 180_000);
});
