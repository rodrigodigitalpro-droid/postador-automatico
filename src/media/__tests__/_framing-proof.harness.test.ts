/**
 * PROOF do fix de ENQUADRAMENTO (M-89/Bug-B): renderiza buildBrollVideo REAL com
 * um clipe LANDSCAPE (16:9) na 1ª cena pra provar que a UI aparece INTEIRA
 * (contida sobre fundo borrado), não cortada/ampliada. Também valida que o
 * filtergraph (split/overlay/format) NÃO quebra o FFmpeg.
 *
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_framing-proof.harness.test.ts
 */
process.env.REEL_SFX = "off"; // isola o teste no vídeo

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
import { buildBrollVideo, toRedHook } from "../video-builder.js";
import { generateNarrationSegments } from "../tts-generator.js";

const DIR = "C:/Users/RODRIG~1/AppData/Local/Temp/reel-qa";
const OUT = path.join(DIR, "framing_proof.mp4");

function genSlide(text: string, i: number, n: number): Buffer {
  const args = {
    text, width: 1080, height: 1920, niche: "inteligência artificial",
    instagram_handle: "inteligenciafelix", slide_number: i + 1, total_slides: n,
  };
  const out = execFileSync("python", ["src/python/generate_image.py", JSON.stringify(args)], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  return Buffer.from(out.trim(), "base64");
}

/** Clipe LANDSCAPE 1920x1080 com texto LARGO — se cortar, o texto some nas bordas. */
function makeLandscapeUiClip(): Buffer {
  fs.mkdirSync(DIR, { recursive: true });
  const p = path.join(DIR, "ui_clip_landscape.mp4");
  execFileSync("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=5",
    "-vf", "drawtext=text='|<---- CHATGPT  UI  LARGA  16x9 ---->|':fontsize=64:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.6:boxborderw=20",
    "-pix_fmt", "yuv420p", "-an", "-t", "5", p,
  ], { stdio: "pipe" });
  return fs.readFileSync(p);
}

describe("PROOF enquadramento (buildBrollVideo clipe landscape contido)", () => {
  it("renderiza reel com clipe landscape na cena 1 e salva o MP4", async () => {
    const TEXTS = [
      "Pra ideias em segundos eu uso o ChatGPT, olha a interface dele aqui na tela.",
      "Depois o Canva monta o visual em segundos.",
      "E o CapCut finaliza o vídeo com legenda automática.",
    ];
    const slideBuffers = TEXTS.map((t, i) => genSlide(t, i, TEXTS.length));
    const narrationSegments = await generateNarrationSegments(TEXTS, "pt-BR");
    const clip = makeLandscapeUiClip();
    // cena 0 = clipe landscape (testa o contain); cenas 1-2 = stills
    const clipBuffers: (Buffer | null)[] = [clip, null, null];

    const buf = await buildBrollVideo({
      clipBuffers,
      slideBuffers,
      narrationSegments,
      musicBuffer: null,
      jobId: randomUUID().replace(/-/g, ""),
      hookFrase: toRedHook(TEXTS[0]),
    });

    fs.writeFileSync(OUT, buf);
    console.log(`[framing] MP4 salvo: ${OUT} (${(buf.length / 1024 / 1024).toFixed(1)}MB)`);
    expect(buf.length).toBeGreaterThan(50_000);
  }, 300_000);
});
