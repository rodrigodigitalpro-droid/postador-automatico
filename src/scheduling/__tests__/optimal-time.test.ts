import { describe, it, expect } from "vitest";
import { windowsForNiche } from "../optimal-time.js";

describe("windowsForNiche", () => {
  it("mapeia emagrecimento para janelas de saúde", () => {
    // M-173 — 3ª janela (manhã) adicionada à família SAUDE.
    expect(windowsForNiche("emagrecimento e chás naturais")).toEqual([
      7.5, 12.5, 20.0,
    ]);
  });

  it("é case-insensitive e usa default para nicho desconhecido", () => {
    // M-173 — 3ª janela (prime time noturno) adicionada ao DEFAULT.
    expect(windowsForNiche("XYZ")).toEqual([12.0, 19.5, 21.0]);
  });
});

describe("M-173 — todo perfil honra postsPerDay até o teto", () => {
  it("qualquer nicho (e o default) tem >= MAX_POSTS_PER_DAY janelas de pico", async () => {
    // Caso real (22/07): fundador subiu pra 3 posts/dia e o perfil TECH só
    // tinha 2 janelas — o 3º post do dia ia SEMPRE pra amanhã, em silêncio.
    const { MAX_POSTS_PER_DAY } = await import("../schedule-plan.js");
    const niches = [
      "inteligência artificial",
      "saúde",
      "educação",
      "gastronomia",
      "espiritualidade",
      "fitness",
      "negócios",
      "beleza",
      "um nicho desconhecido qualquer", // DEFAULT_PROFILE
    ];
    for (const n of niches) {
      expect(
        windowsForNiche(n).length,
        `nicho "${n}" tem menos janelas que MAX_POSTS_PER_DAY`
      ).toBeGreaterThanOrEqual(MAX_POSTS_PER_DAY);
    }
  });
});
