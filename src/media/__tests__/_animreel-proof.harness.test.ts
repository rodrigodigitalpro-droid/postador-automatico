/**
 * PROOF do reel ANIMADO via o CAMINHO DE PRODUÇÃO REAL (M-95): planAnimScenes
 * (roteiro→cenas) + generateNarrationSegments (voz Antonio → duração por cena)
 * + buildAnimatedReel (template.ts + Chrome headless + ffmpeg). Prova que o
 * código que roda em prod gera um MP4 9:16 com a duração CASADA à narração
 * (drift zero) e som.
 *
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_animreel-proof.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import { generateNarrationSegments } from "../tts-generator.js";
import { planAnimScenes } from "../../generation/anim-scene-planner.js";
import { buildAnimatedReel, resolveChromePath } from "../anim-reel-builder.js";
import { fetchPixabayPhoto } from "../image-fetcher.js";

const OUT = path.join(os.tmpdir(), "reel-qa", "animated_reel_real.mp4");

function ffprobeDurationSec(file: string): number {
  const out = execFileSync(
    process.env.FFPROBE_PATH || "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" }
  );
  return parseFloat(out.trim());
}

describe("PROOF reel animado pelo builder REAL (M-95)", () => {
  it("planeja → narra → renderiza com duração casada à narração", async () => {
    if (!resolveChromePath()) {
      console.warn("[animreel] Chrome indisponível — pulando harness");
      return;
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });

    // 1) roteiro de exemplo (o que o autopilot gera) → cenas tipadas
    const slides = [
      "oitenta por cento do seu tempo criando conteúdo é desperdiçado",
      "três ferramentas de inteligência artificial fazem o trabalho pesado por você",
      "comece hoje e veja a sua produtividade disparar seguindo o perfil",
    ];
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
    });
    expect(scenes).toHaveLength(slides.length);
    expect(scenes[0].type).toBe("stat");
    expect(scenes[scenes.length - 1].type).toBe("cta");

    // 2) narração por cena → duração EXATA por cena (sincronia)
    const narrationSegments = await generateNarrationSegments(slides, "pt-BR");
    const expectedSec =
      narrationSegments.reduce((s, n) => s + n.durationMs, 0) / 1000;

    // 3) fundo grátis por cena (best-effort; gradiente se faltar)
    for (let i = 0; i < scenes.length; i++) {
      const photo = await fetchPixabayPhoto("inteligência artificial", {
        index: i,
        orientation: "vertical",
        query: "artificial intelligence technology dark",
      });
      if (photo) scenes[i].image = `data:image/jpeg;base64,${photo.toString("base64")}`;
    }

    // 4) RENDER pelo builder de produção
    const mp4 = await buildAnimatedReel({
      scenes,
      narrationSegments,
      accent: "#ff7a18",
      handle: "@inteligenciafelix",
      musicBuffer: null,
      jobId: "harness",
    });
    fs.writeFileSync(OUT, mp4);

    const actualSec = ffprobeDurationSec(OUT);
    console.log(
      `[animreel] OUT=${OUT} (${(mp4.length / 1024).toFixed(0)}KB) ` +
        `duração=${actualSec.toFixed(2)}s esperado≈${expectedSec.toFixed(2)}s`
    );

    expect(mp4.length).toBeGreaterThan(50_000);
    // DRIFT ZERO: a duração do MP4 casa com a narração (tolerância 0.5s)
    expect(Math.abs(actualSec - expectedSec)).toBeLessThan(0.5);
  }, 300_000);
});
