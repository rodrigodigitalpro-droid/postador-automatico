/**
 * Testes da legenda do "reel modo tweet" (M-111) — foco na regra INEGOCIÁVEL de
 * segurança editorial: crédito da fonte + CTA honesta (nunca DM/link na bio).
 */
import { describe, it, expect } from "vitest";
import {
  buildTweetReelCaption,
  buildSourceCreditBlock,
  composeTweetReelCaption,
  platformLabel,
} from "../tweet-reel-caption.js";

describe("platformLabel", () => {
  it("mapeia as plataformas conhecidas", () => {
    expect(platformLabel("reddit")).toBe("Reddit");
    expect(platformLabel("youtube")).toBe("YouTube");
    // M-134 — "x" minúsculo no crédito ficava torto ("via @autor — x").
    expect(platformLabel("x")).toBe("X");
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
    expect(cap).toContain("🎥 via u/fulano · Reddit");
    expect(cap).toContain(base.sourceUrl);
  });

  it("credita só a plataforma quando não há autor", () => {
    const cap = buildTweetReelCaption({ ...base, author: null });
    expect(cap).toContain("🎥 via Reddit");
    expect(cap).not.toContain(" · Reddit · "); // sem autor pendurado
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
    expect(cap).toContain("🎥 via Canal X · YouTube");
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

// M-129 — bloco de crédito extraído (reusado pela legenda GERADA) e o composer
// da legenda final: com copy da IA usa caption gerada + crédito determinístico;
// sem copy o fallback é BYTE A BYTE a legenda de hoje.
describe("buildSourceCreditBlock (M-129)", () => {
  it("com autor: 'via autor · Plataforma' + fonte original (P-0009: sem travessão)", () => {
    const block = buildSourceCreditBlock({
      author: "@fulano",
      sourcePlatform: "x",
      sourceUrl: "https://x.com/fulano/status/123",
    });
    expect(block).toContain("🎥 via @fulano · X");
    expect(block).toContain("Fonte original: https://x.com/fulano/status/123");
  });

  it("sem autor: credita só a plataforma", () => {
    const block = buildSourceCreditBlock({
      author: null,
      sourcePlatform: "reddit",
      sourceUrl: "https://reddit.com/r/x/abc",
    });
    expect(block).toContain("🎥 via Reddit");
    expect(block).not.toContain(" · Reddit");
  });
});

describe("composeTweetReelCaption (M-129)", () => {
  const base = {
    phrase: "A OpenAI liberou o Sora de graça pra todo mundo.",
    author: "@rowancheung",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/rowancheung/status/123",
  };

  it("copy null → fallback EXATO (byte a byte) pra buildTweetReelCaption", () => {
    expect(composeTweetReelCaption(null, base)).toBe(
      buildTweetReelCaption(base)
    );
    // Também sem autor (o outro braço do crédito).
    const semAutor = { ...base, author: null };
    expect(composeTweetReelCaption(null, semAutor)).toBe(
      buildTweetReelCaption(semAutor)
    );
  });

  it("copy gerada → caption da IA + crédito DETERMINÍSTICO (nunca da IA), sem a CTA fixa", () => {
    const cap = composeTweetReelCaption(
      { caption: "O Sora ficou grátis.\nSem fila, sem assinatura.\nVocê vai testar?" },
      base
    );
    expect(cap).toContain("O Sora ficou grátis.");
    // M-134 — platformLabel mapeia 'x' → 'X' no crédito.
    expect(cap).toContain("🎥 via @rowancheung · X");
    expect(cap).toContain("Fonte original: https://x.com/rowancheung/status/123");
    // A copy gerada traz o próprio CTA — a CTA fixa do fallback NÃO entra.
    expect(cap).not.toContain("Curtiu? Salva e compartilha.");
  });

  it("copy gerada com markdown → limpa (belt determinístico também na IA)", () => {
    const cap = composeTweetReelCaption(
      { caption: "O **Sora** ficou grátis hoje. Salva esse post." },
      base
    );
    expect(cap).toContain("O Sora ficou grátis hoje.");
    expect(cap).not.toContain("**");
  });
});

// P-0009 (Playbook §5.3) — a última linha da marca.
import { comLinhaFinalDaMarca, LINHA_FINAL_DA_MARCA } from "../tweet-reel-caption.js";
describe("comLinhaFinalDaMarca (P-0009)", () => {
  it("põe a linha no fim, uma vez só", () => {
    const NL = String.fromCharCode(10);
    const c = comLinhaFinalDaMarca("Legenda." + NL + NL + "Fonte original: https://x.com/a/status/1");
    expect(c.endsWith(NL + NL + "Feito por IA. Avisado. Com fonte.")).toBe(true);
    expect(comLinhaFinalDaMarca(c)).toBe(c);
    expect(comLinhaFinalDaMarca("")).toBe(LINHA_FINAL_DA_MARCA);
  });
});
