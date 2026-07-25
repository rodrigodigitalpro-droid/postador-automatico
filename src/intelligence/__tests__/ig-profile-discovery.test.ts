// src/intelligence/__tests__/ig-profile-discovery.test.ts
//
// M-183 — Testes da descoberta e validação autônoma de perfis-alvo IG.
// Funções PURAS (sem rede): deriveFollowerRange, extractHandlesFromText,
// isDiscoveryStale e a lógica de validação mockada com vi.fn().
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  deriveFollowerRange,
  extractHandlesFromText,
  isDiscoveryStale,
} from "../ig-profile-discovery.js";

describe("deriveFollowerRange (M-183)", () => {
  it("conta normal → faixa relativa [2×, 10×]", () => {
    const range = deriveFollowerRange(10_000);
    expect(range.min).toBe(20_000);
    expect(range.max).toBe(100_000);
  });

  it("conta pequena (< 500) → faixa absoluta [5 000, 200 000]", () => {
    const range = deriveFollowerRange(100);
    expect(range.min).toBe(5_000);
    expect(range.max).toBe(200_000);
  });

  it("conta no limiar exato (500) → usa faixa relativa", () => {
    const range = deriveFollowerRange(500);
    expect(range.min).toBe(1_000);
    expect(range.max).toBe(5_000);
  });

  it("conta no limiar - 1 (499) → usa faixa absoluta", () => {
    const range = deriveFollowerRange(499);
    expect(range.min).toBe(5_000);
    expect(range.max).toBe(200_000);
  });

  it("conta grande → faixa relativa proporcional", () => {
    const range = deriveFollowerRange(50_000);
    expect(range.min).toBe(100_000);
    expect(range.max).toBe(500_000);
  });

  it("zero seguidores → usa faixa absoluta", () => {
    const range = deriveFollowerRange(0);
    expect(range.min).toBe(5_000);
    expect(range.max).toBe(200_000);
  });
});

describe("extractHandlesFromText (M-183)", () => {
  it("extrai handles simples", () => {
    const text = "@rowancheung e @minchoi são criadores de IA";
    expect(extractHandlesFromText(text)).toEqual(["rowancheung", "minchoi"]);
  });

  it("ignora @ isolado sem handle", () => {
    const text = "fale para @ ou para @ok";
    // "@ok" tem apenas 2 chars → abaixo do mínimo de 3
    const result = extractHandlesFromText(text);
    expect(result).not.toContain("ok");
  });

  it("aceita handles com ponto (ex: diegoalmeida.ia)", () => {
    const text = "@diegoalmeida.ia foi mencionado";
    const result = extractHandlesFromText(text);
    expect(result).toContain("diegoalmeida.ia");
  });

  it("remove ponto final acidental no final do handle", () => {
    const text = "Veja @rowancheung.";
    const result = extractHandlesFromText(text);
    expect(result).toContain("rowancheung");
    expect(result).not.toContain("rowancheung.");
  });

  it("deduplicates handles repetidos", () => {
    const text = "@ia_nicho e novamente @ia_nicho";
    const result = extractHandlesFromText(text);
    expect(result.filter((h) => h === "ia_nicho")).toHaveLength(1);
  });

  it("converte para lowercase", () => {
    const text = "@GeminiAI e @OpenAI";
    const result = extractHandlesFromText(text);
    expect(result).toContain("geminiai");
    expect(result).toContain("openai");
  });

  it("retorna [] quando não há handles", () => {
    expect(extractHandlesFromText("sem arroba nenhum")).toEqual([]);
  });
});

describe("isDiscoveryStale (M-183)", () => {
  const NOW_MS = Date.UTC(2026, 6, 25, 12, 0, 0); // 25/07/2026 12:00 UTC

  it("retorna true quando lastCheckedAt é null (nunca rodou)", () => {
    expect(isDiscoveryStale(null, NOW_MS)).toBe(true);
  });

  it("retorna true quando lastCheckedAt é undefined", () => {
    expect(isDiscoveryStale(undefined, NOW_MS)).toBe(true);
  });

  it("retorna true quando > 7 dias desde o último check", () => {
    const eightDaysAgo = new Date(NOW_MS - 8 * 24 * 3_600_000);
    expect(isDiscoveryStale(eightDaysAgo, NOW_MS, 7)).toBe(true);
  });

  it("retorna false quando < 7 dias desde o último check", () => {
    const twoDaysAgo = new Date(NOW_MS - 2 * 24 * 3_600_000);
    expect(isDiscoveryStale(twoDaysAgo, NOW_MS, 7)).toBe(false);
  });

  it("retorna false quando exatamente 7 dias (borda inclusiva)", () => {
    const exactlySevenDays = new Date(NOW_MS - 7 * 24 * 3_600_000);
    // 7 dias exatos: ageMs === windowMs → NÃO é stale (>  não inclui igual)
    expect(isDiscoveryStale(exactlySevenDays, NOW_MS, 7)).toBe(false);
  });

  it("retorna true quando 7 dias + 1ms", () => {
    const sevenDaysPlusOne = new Date(NOW_MS - 7 * 24 * 3_600_000 - 1);
    expect(isDiscoveryStale(sevenDaysPlusOne, NOW_MS, 7)).toBe(true);
  });

  it("respeita janela customizada", () => {
    const fourDaysAgo = new Date(NOW_MS - 4 * 24 * 3_600_000);
    expect(isDiscoveryStale(fourDaysAgo, NOW_MS, 3)).toBe(true);
    expect(isDiscoveryStale(fourDaysAgo, NOW_MS, 5)).toBe(false);
  });
});
