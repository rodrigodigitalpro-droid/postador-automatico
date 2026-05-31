import { describe, it, expect } from "vitest";
import {
  buildSlideDocuments,
  carouselSpecFromSlides,
  FORMAT_DIMENSIONS,
  type CarouselSpec,
} from "../carousel-html.js";

describe("buildSlideDocuments", () => {
  const baseSpec: CarouselSpec = {
    kicker: "Saúde",
    format: "1:1",
    cover: { title: "Como dormir melhor", subtitle: "Guia rápido" },
    contentSlides: [
      { headline: "Durma no escuro total" },
      { headline: "Evite telas à noite" },
    ],
    cta: { headline: "Gostou?", action: "Siga para mais dicas", handle: "saude" },
  };

  it("retorna um documento por slide (capa + conteúdo + CTA)", () => {
    const docs = buildSlideDocuments(baseSpec);
    const total = 1 + baseSpec.contentSlides.length + 1; // capa + conteúdos + CTA
    expect(docs).toHaveLength(total);
    expect(docs).toHaveLength(4);
  });

  it("cada documento é HTML autossuficiente (<!doctype html>) e contém o texto do slide", () => {
    const docs = buildSlideDocuments(baseSpec);
    for (const doc of docs) {
      expect(doc.toLowerCase()).toContain("<!doctype html>");
    }
    // capa
    expect(docs[0]).toContain("Como dormir melhor");
    // conteúdos
    expect(docs[1]).toContain("Durma no escuro total");
    expect(docs[2]).toContain("Evite telas à noite");
    // CTA
    expect(docs[3]).toContain("Gostou?");
  });

  it("o documento da capa contém o título", () => {
    const docs = buildSlideDocuments(baseSpec);
    expect(docs[0]).toContain(baseSpec.cover.title);
    expect(docs[0]).toContain("slide--cover");
  });

  it("não inclui navegação/setas/dots nos documentos estáticos", () => {
    const docs = buildSlideDocuments(baseSpec);
    for (const doc of docs) {
      expect(doc).not.toContain('class="nav');
      expect(doc).not.toContain('class="dots"');
      expect(doc).not.toContain("track");
    }
  });

  it("dimensiona o body no tamanho exato do formato", () => {
    const oneByOne = buildSlideDocuments({ ...baseSpec, format: "1:1" });
    const { width, height } = FORMAT_DIMENSIONS["1:1"];
    expect(oneByOne[0]).toContain(`width:${width}px`);
    expect(oneByOne[0]).toContain(`height:${height}px`);

    const portrait = buildSlideDocuments({ ...baseSpec, format: "9:16" });
    const dim = FORMAT_DIMENSIONS["9:16"];
    expect(portrait[0]).toContain(`width:${dim.width}px`);
    expect(portrait[0]).toContain(`height:${dim.height}px`);
  });

  it("nº de documentos = nº total de slides via carouselSpecFromSlides", () => {
    const raw = ["Capa", "Dica 1", "Dica 2", "Dica 3", "CTA final"];
    const spec = carouselSpecFromSlides(raw, { format: "1:1" });
    const docs = buildSlideDocuments(spec);
    expect(docs).toHaveLength(raw.length);
  });
});
