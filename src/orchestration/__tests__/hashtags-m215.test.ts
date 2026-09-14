// src/orchestration/__tests__/hashtags-m215.test.ts
//
// M-215 — a hashtag do nicho translitera acentos em vez de apagá-los, e o
// fallback de hashtags passa pela denylist do próprio motor.
//
// ── O QUE FOI MEDIDO (14/09/2026) ─────────────────────────────────────────
// `#intelignciaartificial` (o "ê" apagado por /[^a-z0-9]/) publicado 11 vezes;
// fallback `#viral #reels` — duas tags que estão em GENERIC_HASHTAGS, a
// denylist do anti-slop-guard — em 8 posts. formatHashtags só prefixa '#';
// sanitizeHashtags nunca rodava nesse caminho.
import { describe, it, expect } from "vitest";
import { nicheHashtag, fallbackHashtags } from "../publication-row.js";

describe("M-215 — nicheHashtag translitera", () => {
  it("'Inteligência Artificial' → 'inteligenciaartificial' (não 'intelignciaartificial')", () => {
    expect(nicheHashtag("Inteligência Artificial")).toBe("inteligenciaartificial");
  });
  it("outros acentos e símbolos", () => {
    expect(nicheHashtag("Saúde & Bem-estar")).toBe("saudebemestar");
    expect(nicheHashtag("  Educação Financeira ")).toBe("educacaofinanceira");
  });
  it("nulo/vazio → vazio", () => {
    expect(nicheHashtag(null)).toBe("");
    expect(nicheHashtag("")).toBe("");
  });
});

describe("M-215 — fallbackHashtags nunca publica tag da denylist", () => {
  it("o fallback antigo do reel ('viral', 'reels') sai limpo", () => {
    const h = fallbackHashtags("Inteligência Artificial", ["viral", "reels"]);
    expect(h).toContain("#inteligenciaartificial");
    expect(h).not.toContain("#viral");
    expect(h).not.toContain("#reels");
  });
  it("tags específicas sobrevivem", () => {
    const h = fallbackHashtags("Inteligência Artificial", ["ia", "tecnologia"]);
    expect(h).toBe("#inteligenciaartificial #ia #tecnologia");
  });
  it("sem nicho e só tag genérica → sem hashtag (melhor nada que spam)", () => {
    expect(fallbackHashtags(null, ["viral"])).toBe("");
  });
  it("nicho repetido nas extras não duplica", () => {
    const h = fallbackHashtags("IA", ["ia"]);
    expect(h.split(" ").filter(Boolean)).toEqual(["#ia"]);
  });
});
