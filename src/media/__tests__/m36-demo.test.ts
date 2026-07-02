/**
 * DEMO do M-36 (modo apresentador híbrido) — roda APENAS com SMOKE=1.
 * Simula o formato final: clipes de um APRESENTADOR (na versão real, os
 * clipes-base gravados pelo dono) costurando cenas de b-roll do assunto,
 * com voiceover contínuo + legendas. Saída: samples/demo-m36.mp4.
 *
 * Uso: PIXABAY_API_KEY=<chave> SMOKE=1 npx vitest run src/media/__tests__/m36-demo.test.ts
 */
import { describe, it, expect } from "vitest";
import fs from "fs/promises";
import path from "path";
import { buildBrollVideo } from "../video-builder.js";
import { generateNarrationSegments } from "../tts-generator.js";

const SMOKE = process.env.SMOKE === "1";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

/** Busca 1 clipe do Pixabay por query LIVRE (demo only). */
async function fetchClipByQuery(
  query: string,
  index = 0
): Promise<Buffer | null> {
  const key = process.env.PIXABAY_API_KEY;
  if (!key) return null;
  const url =
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}` +
    `&q=${encodeURIComponent(query)}&safesearch=true&order=popular&per_page=20`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    hits?: Array<{
      duration?: number;
      videos?: { medium?: { url?: string }; small?: { url?: string } };
    }>;
  };
  const usable = (data.hits ?? []).filter((h) => (h.duration ?? 0) >= 5);
  const hit = usable[index % Math.max(1, usable.length)];
  const u = hit?.videos?.medium?.url ?? hit?.videos?.small?.url;
  if (!u) return null;
  const clip = await fetch(u, { headers: { "User-Agent": UA } });
  if (!clip.ok) return null;
  return Buffer.from(await clip.arrayBuffer());
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

describe.runIf(SMOKE)("demo M-36: apresentador híbrido", () => {
  it("monta reel apresentador+b-roll com voiceover", { timeout: 300_000 }, async () => {
    // Roteiro exemplo (nicho IA): apresentador abre, b-roll ilustra, fecha.
    const slides = [
      "Todo mundo está falando dessa inteligência artificial nova",
      "Ela escreve, programa e cria imagens em segundos",
      "Mas o segredo está em como você dá as instruções",
      "Três comandos certos valem mais que uma hora de tentativa",
      "Me segue que amanhã eu mostro os três",
    ];
    const segments = await generateNarrationSegments(slides, "pt-BR");

    // Apresentador: 1 clipe (mesma "pessoa" em todas as costuras — na
    // versão real são os clipes-base do dono). B-roll: cenas de IA.
    const presenter = await fetchClipByQuery("man talking office camera", 0);
    const broll1 = await fetchClipByQuery(
      "artificial intelligence technology",
      0
    );
    const broll2 = await fetchClipByQuery("robot futuristic data", 1);
    expect(presenter).not.toBeNull();

    const clipBuffers = [presenter, broll1, presenter, broll2, presenter];

    const mp4 = await buildBrollVideo({
      clipBuffers,
      slideBuffers: slides.map(() => TINY_PNG),
      narrationSegments: segments,
      musicBuffer: null,
      jobId: "m36demo",
      // M-54: a 1ª frase do roteiro vira a frase-âncora do hook (a TARJA
      // VERMELHA substituiu a manchete branca do M-37; o campo foi renomeado
      // headline → hookFrase e este demo ficou pra trás).
      hookFrase: slides[0],
    });

    expect(mp4.length).toBeGreaterThan(100_000);
    const outDir = path.join(process.cwd(), "samples");
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, "demo-m36.mp4"), mp4);
    console.log(
      `[demo] samples/demo-m36.mp4 (${(mp4.length / 1024 / 1024).toFixed(1)}MB)`
    );
  });
});

describe("m36-demo (placeholder)", () => {
  it("é pulado sem SMOKE=1", () => {
    expect(true).toBe(true);
  });
});
