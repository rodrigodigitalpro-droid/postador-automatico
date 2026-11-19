import { describe, it, expect } from "vitest";
import {
  CANNED_REPLIES,
  cannedReplyFor,
  isTrivialComment,
} from "./canned-reply.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";

// M-224 — resposta pronta (sem LLM) para emoji puro / elogio de até 3 palavras.
describe("M-224 — isTrivialComment", () => {
  it.each(["🔥🔥🔥", "👏🏽👏🏽", "❤️", " 😍 🙌 ", "👍🏻"])(
    "emoji puro é trivial: %s",
    (t) => {
      expect(isTrivialComment(t)).toBe(true);
    }
  );

  it.each(["amei", "Que lindo!!", "muito top 🔥", "Parabéns!", "lindooo", "Incrível"])(
    "elogio curto é trivial: %s",
    (t) => {
      expect(isTrivialComment(t)).toBe(true);
    }
  );

  it.each([
    "",
    "   ",
    "quanto custa?",
    "amei, mas como faço pra começar?",
    "que lindo esse lugar onde fica",
    "bom dia",
    "não gostei",
    "kkkk",
    "@fulana olha isso",
    "1",
  ])("não é trivial: %j", (t) => {
    expect(isTrivialComment(t)).toBe(false);
  });

  it("mais de 3 palavras nunca é trivial, mesmo só de elogio", () => {
    expect(isTrivialComment("amei amei amei amei")).toBe(false);
  });
});

describe("M-224 — cannedReplyFor", () => {
  it("todas as frases do conjunto passam na trava anti-slop e têm pergunta", () => {
    for (const r of CANNED_REPLIES) {
      expect(detectHardSlopInText(r)).toEqual([]);
      expect(r).toMatch(/\?$/);
      expect(r.length).toBeLessThanOrEqual(220);
    }
  });

  it("comentário trivial recebe uma frase do conjunto, estável por seed", () => {
    const a = cannedReplyFor("amei", "c-123");
    expect(a).not.toBeNull();
    expect(CANNED_REPLIES).toContain(a);
    expect(cannedReplyFor("amei", "c-123")).toBe(a);
  });

  it("seeds diferentes variam a frase (não responde tudo igual)", () => {
    const vistas = new Set(
      Array.from({ length: 40 }, (_, i) => cannedReplyFor("🔥", `c${i}`))
    );
    expect(vistas.size).toBeGreaterThan(1);
  });

  it("comentário com conteúdo cai para a IA (null)", () => {
    expect(cannedReplyFor("como faço pra aplicar isso?", "c1")).toBeNull();
  });
});
