import { describe, it, expect } from "vitest";
import {
  toHeadline,
  wrapHeadlineLines,
  buildHeadlineFilters,
} from "../video-builder.js";

describe("toHeadline (M-37)", () => {
  it("caixa alta, sem pontuação final, espaços normalizados", () => {
    expect(toHeadline("  Advogadas tentaram   enganar a IA. ")).toBe(
      "ADVOGADAS TENTARAM ENGANAR A IA"
    );
  });

  it("trunca manchetes longas com reticências em borda de palavra", () => {
    const long = "palavra ".repeat(30);
    const out = toHeadline(long)!;
    expect(out.length).toBeLessThanOrEqual(80);
    expect(out.endsWith("…")).toBe(true);
  });

  it("vazio/null → null", () => {
    expect(toHeadline("")).toBeNull();
    expect(toHeadline(null)).toBeNull();
    expect(toHeadline("   ")).toBeNull();
  });
});

describe("wrapHeadlineLines", () => {
  it("quebra em linhas de até 20 chars sem cortar palavras", () => {
    const lines = wrapHeadlineLines(
      "ADVOGADAS TENTARAM ENGANAR A IA DE UM TRIBUNAL BRASILEIRO"
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(4);
    for (const l of lines) {
      // palavra única maior que o limite é tolerada; senão respeita o teto
      if (l.includes(" ")) expect(l.length).toBeLessThanOrEqual(20);
    }
    expect(lines.join(" ")).toBe(
      "ADVOGADAS TENTARAM ENGANAR A IA DE UM TRIBUNAL BRASILEIRO"
    );
  });
});

describe("buildHeadlineFilters", () => {
  it("gera 1 drawtext por linha, centralizado, com janela de tempo", () => {
    const f = buildHeadlineFilters("Advogadas tentaram enganar a IA");
    const count = (f.match(/drawtext=/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(2);
    expect(f).toContain("x=(w-text_w)/2");
    expect(f).toContain("between(t\\,0.2\\,3)");
    expect(f).toContain("ADVOGADAS");
  });

  it("headline nula/vazia → string vazia (sem filtro)", () => {
    expect(buildHeadlineFilters(null)).toBe("");
    expect(buildHeadlineFilters("")).toBe("");
  });
});
