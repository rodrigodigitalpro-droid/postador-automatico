import { describe, it, expect } from "vitest";
import { pickNextFormat } from "../format-rotation.js";

describe("pickNextFormat (M-69 — rodízio de formato)", () => {
  it("histórico vazio → começa pelo menos-usado, escolha determinística", () => {
    // tudo com count 0 e lastIndex -1 → empate total → ordem ROTATION (carousel)
    expect(pickNextFormat([])).toBe("carousel");
  });

  it("backlog de carrossel (cenário real: 11 carrossel) → força VIDEO (reel)", () => {
    expect(pickNextFormat(["carousel", "carousel", "carousel", "image", "carousel"])).toBe(
      "video"
    );
  });

  it("'reel' no histórico conta como 'video' (formato produzido ≠ gerado)", () => {
    // após um reel, video tem count 1; carousel/image têm 0 → não repete video
    expect(pickNextFormat(["reel"])).not.toBe("video");
  });

  it("M-141: mix converge pra ~2/3 reel + ~1/3 carrossel, ZERO imagem única", () => {
    // Cérebro viral: reel=descoberta (peso 2), carrossel=saves (peso 1),
    // imagem única = -17% YoY → fora do rodízio automático.
    const seq: string[] = [];
    const produced = (f: string) => (f === "video" ? "reel" : f);
    for (let i = 0; i < 6; i++) {
      seq.push(produced(pickNextFormat(seq)));
    }
    expect(seq).not.toContain("image");
    expect(seq.filter((f) => f === "reel").length).toBe(4);
    expect(seq.filter((f) => f === "carousel").length).toBe(2);
  });

  it("garante pelo menos 1 reel a cada 3 posts (cadência de reel)", () => {
    const seq: string[] = [];
    const produced = (f: string) => (f === "video" ? "reel" : f);
    for (let i = 0; i < 9; i++) seq.push(produced(pickNextFormat(seq)));
    // janelas deslizantes de 3 → cada uma tem ao menos um reel
    for (let i = 0; i + 3 <= seq.length; i++) {
      expect(seq.slice(i, i + 3)).toContain("reel");
    }
  });

  it("ignora 'text' (Threads é lane separada, não entra no rodízio visual)", () => {
    // só texto no histórico → tratado como vazio → carousel
    expect(pickNextFormat(["text", "text", "text"])).toBe("carousel");
  });

  it("desempate por LRU: o usado há mais tempo entra primeiro", () => {
    // image usado há mais tempo que carousel; video nunca usado → video vence (count 0)
    expect(pickNextFormat(["image", "carousel"])).toBe("video");
    // sem video disponível na decisão? video sempre disponível; mas validar LRU puro:
    // carousel e image com count 1, video com count 1 → todos 1 → LRU: o mais antigo
    expect(pickNextFormat(["video", "carousel", "image"])).toBe("video"); // video é o mais antigo
  });

  // ── M-109 #escada-de-formatos — o rodízio respeita a escada do plano (allowed).
  describe("gating por plano (parâmetro allowed)", () => {
    it("default (sem allowed) = retrocompat: rodízio cheio, escolhe video no backlog de carrossel", () => {
      // sem passar allowed, comportamento idêntico ao M-69 original.
      expect(
        pickNextFormat(["carousel", "carousel", "carousel", "image", "carousel"]),
      ).toBe("video");
    });

    it("starter (só image) → SEMPRE image, mesmo com backlog que pediria reel", () => {
      // interseção ROTATION ∩ {image} = [image]. Nunca gera reel pra Starter.
      expect(pickNextFormat([], ["image"])).toBe("image");
      expect(
        pickNextFormat(["image", "image", "image"], ["image"]),
      ).toBe("image");
    });

    it("pro (image+carousel, sem reel) → M-141: carrossel-pesado 2:1 com imagem de respiro", () => {
      // review M-141 — sem o formato de descoberta (reel), 100% carrossel
      // seria monotonia: pesos contextuais carousel 2 / image 1.
      const allowed = ["image", "carousel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 6; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(seq).not.toContain("reel");
      expect(seq.filter((f) => f === "carousel").length).toBe(4);
      expect(seq.filter((f) => f === "image").length).toBe(2);
    });

    it("trial/agency (tudo liberado) → M-141: 2/3 reel + 1/3 carrossel, sem imagem", () => {
      const allowed = ["image", "carousel", "reel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 6; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(seq).not.toContain("image");
      expect(seq.filter((f) => f === "reel").length).toBe(4);
    });

    it("allowed vazio → fail-safe 'image' (piso do produto, nunca zera a geração)", () => {
      expect(pickNextFormat(["carousel", "reel"], [])).toBe("image");
    });

    it("allowed só com 'reel' → gera video (ponte de vocabulário reel↔video)", () => {
      expect(pickNextFormat([], ["reel"])).toBe("video");
    });
  });
});
