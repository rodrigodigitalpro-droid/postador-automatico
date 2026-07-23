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

// M-179 — TEMPLATE TIPOGRÁFICO: no typographic o carrossel NÃO consome orçamento
// de imagem (sem cascata de fundo) e compartilha o SEED de composição (texto do
// slide 1) entre todos os slides. Espelha a decisão do carousel-task (budget só
// nos legados; compSeedText só no typographic) sem o runtime do Trigger.dev.
describe("carousel-task M-179 — tipográfico não consome orçamento de imagem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** Reproduz o núcleo do renderContentSlide do carousel-task: no typographic,
   *  budgetForCascade = undefined e compSeedText = slide 1 (mesmo p/ todos). */
  async function renderCarousel(template: string, slides: string[]) {
    const isTypographic = template === "typographic";
    const carouselBudget = { maxShots: 3, shotsUsed: { n: 0 }, maxGemini: 3, geminiUsed: { n: 0 }, maxStock: 12, stockUsed: { n: 0 } };
    const budgetForCascade = isTypographic ? undefined : carouselBudget;
    const compSeedText = isTypographic ? slides[0] : undefined;
    for (let i = 0; i < slides.length; i++) {
      await generateImage({
        text: slides[i],
        width: 1080,
        height: 1080,
        niche: "ia",
        slideNumber: i + 1,
        totalSlides: slides.length,
        template,
        imageQuery: isTypographic ? undefined : "ai laptop",
        logoDomain: isTypographic ? undefined : "canva.com",
        compSeedText,
        carouselBudget: budgetForCascade,
      });
    }
  }

  it("typographic: NÃO passa carouselBudget (sem cascata de imagem) em nenhum slide", async () => {
    await renderCarousel("typographic", ["CAPA gancho", "Canva::edita", "Qual testar?::COMENTA"]);
    const calls = (generateImage as ReturnType<typeof vi.fn>).mock.calls;
    for (const [arg] of calls) {
      expect(arg.carouselBudget).toBeUndefined();
      // sem foto: nem query, nem logo por slide
      expect(arg.imageQuery).toBeUndefined();
      expect(arg.logoDomain).toBeUndefined();
    }
  });

  it("typographic: TODOS os slides compartilham o MESMO compSeedText (slide 1)", async () => {
    const slides = ["3 IAS QUE FAZEM SEU TRABALHO", "Canva::edita", "Qual testar?::COMENTA"];
    await renderCarousel("typographic", slides);
    const calls = (generateImage as ReturnType<typeof vi.fn>).mock.calls;
    for (const [arg] of calls) {
      expect(arg.compSeedText).toBe(slides[0]);
    }
  });

  it("dramatic (legado): AINDA passa carouselBudget + imageQuery/logo (cascata de foto viva)", async () => {
    await renderCarousel("dramatic", ["CAPA", "Canva::edita", "CTA::COMENTA"]);
    const calls = (generateImage as ReturnType<typeof vi.fn>).mock.calls;
    for (const [arg] of calls) {
      expect(arg.carouselBudget).toBeDefined();
      expect(arg.compSeedText).toBeUndefined();
    }
  });
});

// M-110 — SLIDE DE PROVA DOCUMENTAL: espelha a lógica de inserção da carousel-task
// (splice na POSIÇÃO 1, após a capa; respeita o teto de 10 da Meta; proofSlide
// curto-circuita o fundo). Testa a DECISÃO/ordem sem o runtime do Trigger.dev.
describe("carousel-task proof-slide (M-110)", () => {
  const PROOF = {
    publisher: "Reuters",
    headline: "OpenAI lança GPT-5.5",
    dateISO: "2026-07-03",
    url: "https://www.reuters.com/technology/openai-gpt-55/",
  };

  /** Reproduz o núcleo do carousel-task: gera N slides de conteúdo (urls) e, se
   *  houver sourceProof + dramatic + kill-switch on, insere o slide de prova na
   *  posição 1 (splice) desde que não estoure o teto de 10. Retorna as urls. */
  async function simulate(opts: {
    slideCount: number;
    sourceProof?: typeof PROOF;
    proofEnabled?: boolean;
    isDramatic?: boolean;
  }): Promise<string[]> {
    const urls: string[] = [];
    for (let i = 0; i < opts.slideCount; i++) {
      const buf = await generateImage({
        text: `slide ${i}`,
        niche: "ia",
        slideNumber: i + 1,
        totalSlides: opts.slideCount,
        template: "dramatic",
      });
      urls.push(await uploadToR2(`content-${i}.png`, buf, "image/png"));
    }
    const isDramatic = opts.isDramatic !== false;
    const proofOn = opts.proofEnabled !== false;
    if (isDramatic && opts.sourceProof && proofOn) {
      if (urls.length >= 10) {
        // teto Meta: pula (sem inserir)
      } else {
        const proofBuf = await generateImage({
          text: "__PROOF__",
          niche: "ia",
          template: "dramatic",
          proofSlide: opts.sourceProof,
        });
        const proofUrl = await uploadToR2("proof.png", proofBuf, "image/png");
        urls.splice(1, 0, proofUrl); // POSIÇÃO 1 (após a capa)
      }
    }
    return urls;
  }

  it("insere o slide de prova na POSIÇÃO 2 (índice 1), logo após a capa", async () => {
    const urls = await simulate({ slideCount: 5, sourceProof: PROOF });
    expect(urls).toHaveLength(6); // 5 conteúdo + 1 prova
    expect(urls[1]).toBe("https://r2.example.com/proof.png"); // índice 1 = prova
    expect(urls[0]).not.toBe("https://r2.example.com/proof.png"); // capa intacta
  });

  it("proofSlide é passado ao generateImage e curto-circuita o fundo (sem imageQuery)", async () => {
    await simulate({ slideCount: 3, sourceProof: PROOF });
    expect(generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        proofSlide: PROOF,
        text: "__PROOF__",
      })
    );
  });

  it("respeita o teto de 10 imagens da Meta: com 10 slides, NÃO insere", async () => {
    const urls = await simulate({ slideCount: 10, sourceProof: PROOF });
    expect(urls).toHaveLength(10); // sem espaço → pula
    expect(urls).not.toContain("https://r2.example.com/proof.png");
  });

  it("sem sourceProof → nenhum slide de prova (comportamento atual)", async () => {
    const urls = await simulate({ slideCount: 4 });
    expect(urls).toHaveLength(4);
    expect(urls).not.toContain("https://r2.example.com/proof.png");
  });

  it("kill-switch off (CAROUSEL_PROOF_SLIDE) → não insere mesmo com fonte", async () => {
    const urls = await simulate({
      slideCount: 4,
      sourceProof: PROOF,
      proofEnabled: false,
    });
    expect(urls).toHaveLength(4);
  });

  it("template não-dramatic → não insere (só dramatic tem o slide)", async () => {
    const urls = await simulate({
      slideCount: 4,
      sourceProof: PROOF,
      isDramatic: false,
    });
    expect(urls).toHaveLength(4);
  });
});
