/**
 * Testes da legenda do "reel modo tweet" (M-111) — foco na regra INEGOCIÁVEL de
 * segurança editorial: crédito da fonte + CTA honesta (nunca DM/link na bio).
 */
import { describe, it, expect } from "vitest";
import {
  buildTweetReelCaption,
  platformLabel,
} from "../tweet-reel-caption.js";

describe("platformLabel", () => {
  it("mapeia as plataformas conhecidas", () => {
    expect(platformLabel("reddit")).toBe("Reddit");
    expect(platformLabel("youtube")).toBe("YouTube");
  });
  it("cai num rótulo genérico pra desconhecido/vazio", () => {
    expect(platformLabel("tiktok")).toBe("tiktok");
    expect(platformLabel("")).toBe("fonte");
  });
});

describe("buildTweetReelCaption", () => {
  const base = {
    phrase: "Quando a IA some por um dia, o mundo percebe o quanto depende dela.",
    sourcePlatform: "reddit",
    sourceUrl: "https://www.reddit.com/r/artificial/comments/abc123",
  };

  it("credita autor + plataforma quando há autor identificável", () => {
    const cap = buildTweetReelCaption({ ...base, author: "u/fulano" });
    expect(cap).toContain("🎥 via u/fulano — Reddit");
    expect(cap).toContain(base.sourceUrl);
  });

  it("credita só a plataforma quando não há autor", () => {
    const cap = buildTweetReelCaption({ ...base, author: null });
    expect(cap).toContain("🎥 via Reddit");
    expect(cap).not.toContain(" — Reddit — "); // sem autor pendurado
    expect(cap).toContain(base.sourceUrl);
  });

  it("NUNCA promete DM nem link na bio (CTA honesta)", () => {
    const cap = buildTweetReelCaption({ ...base, author: "u/x" }).toLowerCase();
    expect(cap).not.toContain("dm");
    expect(cap).not.toContain("direct");
    expect(cap).not.toContain("link na bio");
    expect(cap).not.toContain("chama no priv");
  });

  it("sempre traz o link da FONTE ORIGINAL (crédito rastreável)", () => {
    const cap = buildTweetReelCaption({
      ...base,
      author: "Canal X",
      sourcePlatform: "youtube",
      sourceUrl: "https://youtube.com/watch?v=xyz",
    });
    expect(cap).toContain("Fonte original: https://youtube.com/watch?v=xyz");
    expect(cap).toContain("🎥 via Canal X — YouTube");
  });

  it("limpa markdown de ênfase da frase (o IG mostra os símbolos literais)", () => {
    const cap = buildTweetReelCaption({
      ...base,
      phrase: "isso é **muito** importante",
      author: null,
    });
    expect(cap).toContain("isso é muito importante");
    expect(cap).not.toContain("**");
  });
});
