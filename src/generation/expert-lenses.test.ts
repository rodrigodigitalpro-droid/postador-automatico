import { describe, it, expect, afterEach } from "vitest";
import {
  selectLensesForPost,
  buildLensGenerationBlock,
  buildLensCritiqueBlock,
  lensesEnabled,
  type LensId,
} from "./expert-lenses.js";

// O kill-switch lê process.env.CONTENT_LENSES — salva/restaura pra não vazar
// estado entre testes.
const ORIGINAL = process.env.CONTENT_LENSES;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.CONTENT_LENSES;
  else process.env.CONTENT_LENSES = ORIGINAL;
});

describe("selectLensesForPost", () => {
  it("image → copy + brand", () => {
    expect(selectLensesForPost("image")).toEqual(["copy", "brand"]);
  });

  it("video → story + growth + brand", () => {
    expect(selectLensesForPost("video")).toEqual(["story", "growth", "brand"]);
  });

  it("carousel default → copy + brand + growth", () => {
    expect(selectLensesForPost("carousel")).toEqual(["copy", "brand", "growth"]);
  });

  it('carousel "fio"/thread → storytelling pesa (story + brand + growth)', () => {
    expect(selectLensesForPost("carousel", "thread")).toEqual([
      "story",
      "brand",
      "growth",
    ]);
  });

  it("sem formato (geração) → todas as 4 lentes", () => {
    expect(selectLensesForPost()).toEqual(["copy", "story", "brand", "growth"]);
  });

  it("formato desconhecido → fallback pra todas as 4 lentes", () => {
    expect(selectLensesForPost("reel")).toEqual([
      "copy",
      "story",
      "brand",
      "growth",
    ]);
  });
});

describe("lensesEnabled (kill-switch)", () => {
  it("default é ligado (env ausente)", () => {
    delete process.env.CONTENT_LENSES;
    expect(lensesEnabled()).toBe(true);
  });

  it("'off' desliga (case-insensitive)", () => {
    process.env.CONTENT_LENSES = "OFF";
    expect(lensesEnabled()).toBe(false);
  });

  it("'on' liga", () => {
    process.env.CONTENT_LENSES = "on";
    expect(lensesEnabled()).toBe(true);
  });
});

describe("buildLensGenerationBlock", () => {
  it("inclui a tag <expert_council> e uma diretriz da lente pedida", () => {
    delete process.env.CONTENT_LENSES;
    const block = buildLensGenerationBlock(["copy"]);
    expect(block).toContain("<expert_council>");
    expect(block).toContain("slippery slide");
  });

  it("vazio quando desligado por env", () => {
    process.env.CONTENT_LENSES = "off";
    expect(buildLensGenerationBlock(["copy", "story"])).toBe("");
  });

  it("vazio para lista vazia de lentes", () => {
    delete process.env.CONTENT_LENSES;
    expect(buildLensGenerationBlock([])).toBe("");
  });
});

describe("buildLensCritiqueBlock", () => {
  it("inclui uma checagem 'fraqueza → conserto' da lente pedida", () => {
    delete process.env.CONTENT_LENSES;
    const block = buildLensCritiqueBlock(["growth"]);
    expect(block.toLowerCase()).toContain("copiável");
  });

  it("vazio quando desligado por env", () => {
    process.env.CONTENT_LENSES = "off";
    const ids: LensId[] = ["copy", "brand"];
    expect(buildLensCritiqueBlock(ids)).toBe("");
  });
});
