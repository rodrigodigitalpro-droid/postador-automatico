/**
 * HARNESS (manual) — DEMO REAL do reel v5 pro veredito do fundador (M-112).
 *
 * Diferente do _reelv5-m112 (clipes de teste, áudio senoidal): este usa o
 * CAMINHO DE PRODUÇÃO inteiro com REDE — b-roll de VÍDEO real do Pixabay via
 * fetchBrollClip (o mesmo fetcher do video-task, com relevância/denylist) e
 * NARRAÇÃO real via Edge TTS (grátis, voz Antonio pt-BR). Conteúdo de demo
 * (nunca publicado). Requer PEXELS_API_KEY no env.
 *
 *   PIXABAY_API_KEY (via .env) — npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_reelv5-real.harness.test.ts
 */
import "dotenv/config";
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildAnimatedReel, resolveChromePath } from "../anim-reel-builder.js";
import { planAnimScenes } from "../../generation/anim-scene-planner.js";
import { fetchBrollClip } from "../broll-fetcher.js";
import { generateNarrationSegments } from "../tts-generator.js";
import { fetchBackgroundMusic } from "../music-fetcher.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const OUT_DIR = path.join(ROOT, "_proofs_m112");

describe("reel v5 — demo REAL (Pexels + Edge TTS)", () => {
  it("monta o reel v5 com b-roll real e narração real", async () => {
    const chrome = resolveChromePath();
    expect(chrome, "Chrome local necessário").toBeTruthy();
    expect(process.env.PIXABAY_API_KEY, "PIXABAY_API_KEY necessário (.env)").toBeTruthy();

    // Roteiro realista de NOTÍCIA de IA (conteúdo de demo — nunca publicado).
    // M-112c — roteiro COMPLETO (feedback do fundador: claim sem o COMO é
    // informação incompleta). Cada beat nomeia a ferramenta E a ação.
    const slides = [
      "A OpenAI liberou geração de vídeo pra todo mundo e quase ninguém percebeu.",
      "Dentro do app do ChatGPT, você descreve a cena em uma frase e o Sora entrega o vídeo pronto em segundos.",
      "E todo vídeo sai com identificação de origem embutida, pra qualquer um verificar que foi feito por IA.",
      "Segue o perfil pra não perder o próximo movimento da IA.",
    ];
    const labels = ["", "SORA NO CHATGPT", "RASTRO ANTI-DEEPFAKE", ""];
    const brollQueries = [
      "artificial intelligence computer screen",
      "person using laptop browser",
      "digital security data",
    ];

    const scenes = planAnimScenes(slides, {
      hookFrase: "A OPENAI LIBEROU VÍDEO PRA TODO MUNDO",
      labels,
    });
    expect(scenes.length).toBe(slides.length);

    // B-roll REAL por cena de conteúdo (produção usa o mesmo fetcher).
    const tempClips: string[] = [];
    for (let i = 0; i < 3; i++) {
      const clip = await fetchBrollClip("inteligencia artificial", {
        index: i,
        minDurationSec: 3,
        query: brollQueries[i],
      });
      if (clip) {
        const p = path.join(os.tmpdir(), `v5real-${i}.mp4`);
        fs.writeFileSync(p, clip);
        tempClips.push(p);
        (scenes[i] as { video?: string }).video = p;
      }
    }
    expect(tempClips.length, "pelo menos 2 clipes reais do Pixabay").toBeGreaterThanOrEqual(2);

    // Narração REAL (Edge TTS grátis — mesma voz de produção sem cota Gemini).
    const narrationSegments = await generateNarrationSegments(slides, "pt-BR");
    expect(narrationSegments.length).toBe(slides.length);

    try {
      // Música da BIBLIOTECA real (mesmo caminho de produção — R2 music/<mood>,
      // com ducking sob a narração no ffmpeg do builder).
      const musicBuffer = await fetchBackgroundMusic(
        "inteligencia artificial",
        null,
        "electronic"
      );
      const mp4 = await buildAnimatedReel({
        scenes: scenes.map((sc, i) => ({
          ...sc,
          durationMs: narrationSegments[i].durationMs,
        })),
        narrationSegments,
        accent: "#22d3ee",
        handle: "inteligenciafelix",
        jobId: "v5-real-demo",
        // M-112d — notícia de MEGA-marca não revela a marca (ruído): revela o
        // PERFIL, que é o que o CTA pede pra memorizar (regra nova da produção).
        reveal: "@inteligenciafelix",
        musicBuffer,
      });
      fs.mkdirSync(OUT_DIR, { recursive: true });
      const outMp4 = path.join(OUT_DIR, "reel_v5_REAL.mp4");
      fs.writeFileSync(outMp4, mp4);
      expect(mp4.length).toBeGreaterThan(200_000);

      // Frames de inspeção (2 por cena aprox.)
      const totalSec =
        narrationSegments.reduce((s, n) => s + n.durationMs, 0) / 1000;
      for (let k = 0; k < 6; k++) {
        const t = ((k + 0.5) * totalSec) / 6;
        execFileSync(process.env.FFMPEG_PATH || "ffmpeg", [
          "-y", "-ss", t.toFixed(2), "-i", outMp4,
          "-frames:v", "1", path.join(OUT_DIR, `real_frame_${k}.png`),
        ], { stdio: "pipe" });
      }
    } finally {
      for (const p of tempClips) fs.rmSync(p, { force: true });
    }
  }, 600_000);
});
