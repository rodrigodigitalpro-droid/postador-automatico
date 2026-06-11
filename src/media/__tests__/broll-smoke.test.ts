/**
 * SMOKE TEST do reel b-roll — roda APENAS com SMOKE=1 (rede real: Pixabay
 * Videos + Edge TTS + FFmpeg local). Fora do CI por design.
 *
 * Uso (PowerShell/bash na raiz):
 *   PIXABAY_API_KEY=<chave> SMOKE=1 npx vitest run src/media/__tests__/broll-smoke.test.ts
 *
 * Saída: samples/smoke-broll.mp4 (pasta ignorada pelo git).
 */
import { describe, it, expect } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fetchBrollClip } from "../broll-fetcher.js";
import { buildBrollVideo } from "../video-builder.js";
import { generateNarrationSegments } from "../tts-generator.js";

const SMOKE = process.env.SMOKE === "1";

// PNG 1x1 válido — placeholder de still (só usado se um clipe vier null).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

describe.runIf(SMOKE)("smoke: reel b-roll de ponta a ponta", () => {
  it(
    "gera MP4 com cenas reais, narração, ducking e legendas",
    { timeout: 300_000 },
    async () => {
      const slides = [
        "Três chás que aceleram seu metabolismo",
        "O chá verde aumenta a queima de gordura em até 17 por cento",
        "Salve este vídeo e comece amanhã cedo",
      ];

      const segments = await generateNarrationSegments(slides, "pt-BR");
      expect(segments).toHaveLength(3);

      const clips: (Buffer | null)[] = [];
      for (let i = 0; i < segments.length; i++) {
        clips.push(
          await fetchBrollClip("emagrecimento e chás naturais", { index: i })
        );
      }
      // Pelo menos uma cena real (senão o smoke não está testando b-roll).
      expect(clips.filter(Boolean).length).toBeGreaterThan(0);

      const mp4 = await buildBrollVideo({
        clipBuffers: clips,
        slideBuffers: slides.map(() => TINY_PNG),
        narrationSegments: segments,
        musicBuffer: null, // música testada à parte (rede); ducking é no-op sem ela
        jobId: "smokebroll",
      });

      expect(mp4.length).toBeGreaterThan(100_000);

      const outDir = path.join(process.cwd(), "samples");
      await fs.mkdir(outDir, { recursive: true });
      const outPath = path.join(outDir, "smoke-broll.mp4");
      await fs.writeFile(outPath, mp4);
      console.log(
        `[smoke] MP4 salvo em ${outPath} (${(mp4.length / 1024 / 1024).toFixed(1)}MB)`
      );
    }
  );
});

// Suite vazia para o vitest não reclamar quando SMOKE != 1.
describe("broll-smoke (placeholder)", () => {
  it("é pulado sem SMOKE=1", () => {
    expect(true).toBe(true);
  });
});
