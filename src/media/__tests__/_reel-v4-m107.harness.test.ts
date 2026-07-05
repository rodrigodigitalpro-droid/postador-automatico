/**
 * HARNESS (manual, fora do npm test) — PROVA VISUAL do reel v4 (M-107 lado B).
 *
 * Exercita, num MP4 real (silencioso — a prova é VISUAL), os upgrades da régua
 * dos 11 concorrentes:
 *   • kicker ≠ título (M-107 #3 — dedupeKickerTitle no planner);
 *   • WORDMARK tipográfico da ferramenta quando a cena cita marca sem imagem
 *     (M-107 #4 — video-task deriva de brollDomains; aqui simulado direto);
 *   • karaokê AMARELO #FFE600 na palavra ativa (M-107 #7);
 *   • NAME-REVEAL gigante na última cena (M-107 #5 — reveal="Canva");
 *   • tarja vermelha do hook (M-106 #7a) e demais heranças (beats, whip, .cap).
 *
 * Saída: referencias/internas/reel-v4-m107-demo.mp4 + frames de inspeção em
 * referencias/dossies/frames-reel-v4/. Rode:
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_reel-v4-m107.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  planAnimScenes,
  toolWordmarkFromDomain,
} from "../../generation/anim-scene-planner.js";
import { renderTemplateWithData, type AnimReelData } from "../reel-template.js";
import { resolveChromePath } from "../anim-reel-builder.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const OUT_MP4 = path.join(ROOT, "referencias", "internas", "reel-v4-m107-demo.mp4");
const OUT_FRAMES = path.join(ROOT, "referencias", "dossies", "frames-reel-v4");
const FPS = 24;
const W = 1080;
const H = 1920;

describe("reel v4 (M-107) — demo visual", () => {
  it("renderiza o MP4 de prova com wordmark + karaokê amarelo + name-reveal", async () => {
    const chrome = resolveChromePath();
    expect(chrome, "Chrome local necessário pro harness").toBeTruthy();

    // Roteiro realista de ferramenta (mesma família dos posts reais).
    const slides = [
      "Canva com IA mudou o jogo do design.",
      "O problema: você paga 5 apps diferentes pra fazer um único post.",
      "87% dos criadores economizam tempo com o Magic Studio.",
      "Na prática o Canva faz: design pronto, vídeo curto, apresentação inteira.",
      "Segue o perfil pra não perder a próxima ferramenta.",
    ];
    const scenes = planAnimScenes(slides, {
      hookFrase: "CANVA COM IA MUDOU O JOGO",
    });
    expect(scenes.length).toBe(slides.length);

    // M-107 #4 — cena 2 e 4 citam a marca sem imagem: wordmark tipográfico
    // (video-task deriva de brollDomains[i]; aqui simulamos o mesmo caminho).
    const wordmark = toolWordmarkFromDomain("canva.com");
    expect(wordmark).toBe("Canva");
    scenes[3].wordmark = wordmark;

    const durations = [2200, 2900, 2900, 3100, 3200];
    const data: AnimReelData = {
      accent: "#22d3ee",
      handle: "inteligenciafelix",
      scenes: scenes.map((sc, i) => ({ ...sc, durationMs: durations[i] })),
      narrations: slides, // karaokê aproximado (palavra ativa AMARELA)
      redHook: true,
      reveal: "Canva", // M-107 #5 — name-reveal gigante no fim
    };

    const dir = path.join(os.tmpdir(), "reel-v4-m107");
    const framesDir = path.join(dir, "frames");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });

    const { default: puppeteer } = await import("puppeteer-core");
    const browser = await puppeteer.launch({
      executablePath: chrome!,
      headless: true,
      args: ["--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=1"],
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
      await page.setContent(renderTemplateWithData(data), { waitUntil: "load" });
      await page.evaluate(
        () => (globalThis as any).document?.fonts?.ready
      );
      const total: number = await page.evaluate(
        () => (globalThis as any).__TOTAL_MS__ as number
      );
      expect(total).toBeGreaterThan(10_000);

      const n = Math.round((total / 1000) * FPS);
      for (let i = 0; i < n; i++) {
        await page.evaluate((tt: number) => (globalThis as any).seek(tt), (i / FPS) * 1000);
        await page.screenshot({
          path: path.join(framesDir, `f_${String(i).padStart(4, "0")}.jpg`),
          type: "jpeg",
          quality: 90,
          clip: { x: 0, y: 0, width: W, height: H },
        });
      }
    } finally {
      await browser.close().catch(() => {});
    }

    fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });
    execFileSync(
      process.env.FFMPEG_PATH || "ffmpeg",
      ["-y", "-framerate", String(FPS), "-i", path.join(framesDir, "f_%04d.jpg"),
       "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", String(FPS), OUT_MP4],
      { stdio: "pipe" }
    );
    expect(fs.statSync(OUT_MP4).size).toBeGreaterThan(100_000);

    // Frames de inspeção (1 por segundo aprox.) pro dossiê de referência.
    fs.rmSync(OUT_FRAMES, { recursive: true, force: true });
    fs.mkdirSync(OUT_FRAMES, { recursive: true });
    const all = fs.readdirSync(framesDir).sort();
    for (let s = 0; s < all.length; s += FPS) {
      fs.copyFileSync(
        path.join(framesDir, all[s]),
        path.join(OUT_FRAMES, `sec_${String(Math.floor(s / FPS)).padStart(2, "0")}.jpg`)
      );
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }, 300_000);
});
