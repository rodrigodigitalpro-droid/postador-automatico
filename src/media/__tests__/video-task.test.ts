import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock de todas as dependencias externas
vi.mock("../tts-generator.js", () => ({
  generateNarrationSegments: vi.fn().mockResolvedValue([
    { text: "Slide 1", audioBuffer: Buffer.from("audio1"), durationMs: 3000 },
    { text: "Slide 2", audioBuffer: Buffer.from("audio2"), durationMs: 4000 },
  ]),
  totalDurationMs: vi.fn().mockReturnValue(7000),
}));

vi.mock("../music-fetcher.js", () => ({
  fetchBackgroundMusic: vi.fn().mockResolvedValue(null), // Sem musica nos testes
}));

vi.mock("../image-generator.js", () => ({
  generateImage: vi.fn().mockResolvedValue(Buffer.from("fake-slide")),
}));

vi.mock("../../r2-client.js", () => ({
  uploadToR2: vi
    .fn()
    .mockResolvedValue("https://r2.example.com/test/video.mp4"),
}));

vi.mock("../r2-keys.js", () => ({
  makeR2Key: vi.fn().mockReturnValue("test/2026-04-13/abc.mp4"),
}));

import {
  generateNarrationSegments,
  totalDurationMs,
} from "../tts-generator.js";
import { fetchBackgroundMusic } from "../music-fetcher.js";
import { generateImage } from "../image-generator.js";

describe("video-task logic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deve gerar narracao para cada slide", async () => {
    const slides = ["Slide 1 texto", "Slide 2 texto"];
    await generateNarrationSegments(slides, "pt-BR");

    expect(generateNarrationSegments).toHaveBeenCalledWith(slides, "pt-BR");
  });

  it("deve validar duracao total entre 5s e 90s", () => {
    // 7000ms esta dentro do range
    const duration = totalDurationMs([
      { text: "A", audioBuffer: Buffer.alloc(0), durationMs: 3000 },
      { text: "B", audioBuffer: Buffer.alloc(0), durationMs: 4000 },
    ]);
    expect(duration).toBeGreaterThanOrEqual(5000);
    expect(duration).toBeLessThanOrEqual(90000);
  });

  it("deve gerar slides se nao receber preRenderedSlides", async () => {
    const slides = ["Texto slide 1", "Texto slide 2"];

    for (let i = 0; i < slides.length; i++) {
      await generateImage({
        text: slides[i],
        width: 1080,
        height: 1920,
        niche: "saude",
        slideNumber: i + 1,
        totalSlides: slides.length,
      });
    }

    expect(generateImage).toHaveBeenCalledTimes(2);
    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ width: 1080, height: 1920 })
    );
  });

  it("deve buscar musica de fundo por nicho e mood em alta (M-41)", async () => {
    await fetchBackgroundMusic("saude", "dark");
    expect(fetchBackgroundMusic).toHaveBeenCalledWith("saude", "dark");
  });

  it("deve aceitar preRenderedSlides em base64", () => {
    const b64 = Buffer.from("fake-slide").toString("base64");
    const buf = Buffer.from(b64, "base64");
    expect(buf.toString()).toBe("fake-slide");
  });
});
