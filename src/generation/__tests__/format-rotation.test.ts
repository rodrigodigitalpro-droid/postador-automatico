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

  it("rotação converge para ~1/3 de cada (3 posts → 3 formatos distintos)", () => {
    const seq: string[] = [];
    const produced = (f: string) => (f === "video" ? "reel" : f);
    for (let i = 0; i < 3; i++) {
      const next = pickNextFormat(seq);
      seq.push(produced(next));
    }
    expect(new Set(seq)).toEqual(new Set(["carousel", "image", "reel"]));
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

    it("pro (image+carousel) → nunca escolhe video, alterna entre os 2 liberados", () => {
      const allowed = ["image", "carousel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 4; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(seq).not.toContain("reel");
      expect(new Set(seq)).toEqual(new Set(["image", "carousel"]));
    });

    it("trial/agency (tudo liberado) → converge para os 3 formatos, reel incluso", () => {
      const allowed = ["image", "carousel", "reel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 3; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(new Set(seq)).toEqual(new Set(["carousel", "image", "reel"]));
    });

    it("allowed vazio → fail-safe 'image' (piso do produto, nunca zera a geração)", () => {
      expect(pickNextFormat(["carousel", "reel"], [])).toBe("image");
    });

    it("allowed só com 'reel' → gera video (ponte de vocabulário reel↔video)", () => {
      expect(pickNextFormat([], ["reel"])).toBe("video");
    });
  });
});
