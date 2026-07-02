// M-79 — chunkText agora limita por LARGURA (chars) além de nº de palavras,
// pra legenda do reel NUNCA cortar nas bordas (era o "...USTOS OPERACIONAIS
// DRASTICAMENT" estourando a 1080px).
import { describe, it, expect } from "vitest";
import { chunkText } from "../video-builder.js";

const MAX = 18; // espelha MAX_CHUNK_CHARS

describe("chunkText (M-79 — legenda não corta)", () => {
  it("quebra o caso real que cortava (3 palavras longas > 18 chars)", () => {
    const chunks = chunkText("custos operacionais drasticamente");
    // antes: 1 chunk de 33 chars (cortava). agora: cada chunk ≤ 18 chars.
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(MAX);
  });

  it("nenhum chunk passa do limite de largura, em vários textos", () => {
    const textos = [
      "agentes de inteligência artificial transformam empresas inteiras",
      "produtividade e redução de custos operacionais imediatamente",
      "o futuro do trabalho já começou agora",
    ];
    for (const t of textos) {
      for (const c of chunkText(t)) {
        expect(c.length).toBeLessThanOrEqual(MAX);
      }
    }
  });

  it("frases curtas continuam em poucos chunks (não fragmenta à toa)", () => {
    expect(chunkText("o futuro chegou")).toEqual(["o futuro chegou"]);
  });

  it("palavra única longa vira seu próprio chunk (sem quebrar a palavra)", () => {
    const chunks = chunkText("agente revolucionário multidimensional");
    // cada palavra inteira preservada (nunca corta no meio da palavra)
    expect(chunks.join(" ")).toBe("agente revolucionário multidimensional");
  });

  it("texto vazio → sem chunks", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   ")).toEqual([]);
  });
});
