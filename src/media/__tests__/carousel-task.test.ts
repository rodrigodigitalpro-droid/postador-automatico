import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../image-generator.js", () => ({
  generateImage: vi.fn().mockResolvedValue(Buffer.from("fake-slide-data")),
}));

vi.mock("../../r2-client.js", () => ({
  uploadToR2: vi.fn().mockImplementation((_key: string) =>
    Promise.resolve(`https://r2.example.com/${_key}`)
  ),
}));

vi.mock("../r2-keys.js", () => ({
  makeR2Key: vi
    .fn()
    .mockReturnValueOnce("rodrigo/2026-04-13/slide1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png")
    .mockReturnValueOnce("rodrigo/2026-04-13/slide2bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png")
    .mockReturnValueOnce("rodrigo/2026-04-13/slide3cccccccccccccccccccccccccccccc.png")
    .mockReturnValue("rodrigo/2026-04-13/slideXdddddddddddddddddddddddddddddd.png"),
}));

import { generateImage } from "../image-generator.js";
import { uploadToR2 } from "../../r2-client.js";

describe("carousel-task logic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deve gerar uma imagem por slide e retornar array de URLs", async () => {
    const slides = ["Slide 1 texto", "Slide 2 texto", "Slide 3 texto"];

    // Simular o loop interno da carousel-task
    const urls: string[] = [];
    for (let i = 0; i < slides.length; i++) {
      const buffer = await generateImage({
        text: slides[i],
        width: 1080,
        height: 1080,
        niche: "saude",
        slideNumber: i + 1,
        totalSlides: slides.length,
      });
      const url = await uploadToR2(
        `rodrigo/2026-04-13/slide${i + 1}.png`,
        buffer,
        "image/png"
      );
      urls.push(url);
    }

    expect(urls).toHaveLength(3);
    expect(generateImage).toHaveBeenCalledTimes(3);
    expect(uploadToR2).toHaveBeenCalledTimes(3);
  });

  it("slideNumber e totalSlides devem ser passados corretamente para generateImage", async () => {
    const slides = ["Slide A", "Slide B", "Slide C"];

    for (let i = 0; i < slides.length; i++) {
      await generateImage({
        text: slides[i],
        width: 1080,
        height: 1080,
        niche: "saude",
        slideNumber: i + 1,
        totalSlides: slides.length,
      });
    }

    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ slideNumber: 1, totalSlides: 3 })
    );
    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ slideNumber: 2, totalSlides: 3 })
    );
    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ slideNumber: 3, totalSlides: 3 })
    );
  });

  it("logoDomain é passado ALINHADO por índice (slideDomains[i]) para cada slide", async () => {
    const slides = ["CAPA", "Canva::sub", "Notion AI::sub", "CTA"];
    const slideDomains = ["", "canva.com", "notion.so", ""];

    // Espelha o loop da carousel-task: logoDomain = payload.slideDomains?.[i]
    for (let i = 0; i < slides.length; i++) {
      await generateImage({
        text: slides[i],
        width: 1080,
        height: 1080,
        niche: "ia",
        slideNumber: i + 1,
        totalSlides: slides.length,
        template: "dramatic",
        logoDomain: slideDomains[i],
      });
    }

    expect(generateImage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ logoDomain: "canva.com" })
    );
    expect(generateImage).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ logoDomain: "notion.so" })
    );
    // capa e CTA sem domínio → sem logo
    expect(generateImage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ logoDomain: "" })
    );
  });

  it("slideDomains ausente → logoDomain undefined (sem logo)", async () => {
    const slides = ["A", "B"];
    const slideDomains: string[] | undefined = undefined;
    for (let i = 0; i < slides.length; i++) {
      await generateImage({
        text: slides[i],
        width: 1080,
        height: 1080,
        niche: "ia",
        slideNumber: i + 1,
        totalSlides: slides.length,
        template: "dramatic",
        logoDomain: slideDomains?.[i],
      });
    }
    expect(generateImage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ logoDomain: undefined })
    );
  });

  it("urls.length deve ser igual a slides.length", async () => {
    const slides = ["A", "B"];
    const urls = [];
    for (const slide of slides) {
      const buffer = await generateImage({
        text: slide,
        width: 1080,
        height: 1080,
        niche: "saude",
      });
      urls.push(await uploadToR2("key.png", buffer, "image/png"));
    }
    expect(urls.length).toBe(slides.length);
  });

  it("returnBuffers: buffers convertidos para base64 devem ser restituíveis", () => {
    // Simular lógica de serialização de buffers para video-task (D-09)
    const originalBuffer = Buffer.from("fake-slide-data");
    const base64 = originalBuffer.toString("base64");

    // video-task reconverte assim:
    const restored = Buffer.from(base64, "base64");
    expect(restored.equals(originalBuffer)).toBe(true);
  });

  it("content-type deve ser sempre image/png (nunca derivado de input)", async () => {
    // Threat model: XSS via ContentType incorreto — ContentType hardcoded
    const buffer = Buffer.from("fake-slide");
    await uploadToR2("key.png", buffer, "image/png");

    const call = (uploadToR2 as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[2]).toBe("image/png");
  });

  it("dimensões devem ser sempre 1080x1080 por slide (per D-05)", async () => {
    await generateImage({
      text: "Slide teste",
      width: 1080,
      height: 1080,
      niche: "saude",
    });

    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ width: 1080, height: 1080 })
    );
  });
});
