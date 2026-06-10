import { describe, it, expect } from "vitest";
import {
  shouldReplyToComment,
  buildReplyPrompt,
  parseReplyText,
  type IgComment,
} from "./comment-replier.js";

const comment = (over: Partial<IgComment>): IgComment => ({
  id: "c1",
  text: "Adorei a dica!",
  username: "cliente_feliz",
  timestamp: null,
  ...over,
});

describe("shouldReplyToComment", () => {
  it("responde a comentário normal de terceiro", () => {
    expect(shouldReplyToComment(comment({}), "minha_marca")).toBe(true);
  });

  it("NUNCA responde a si mesmo (case-insensitive)", () => {
    expect(
      shouldReplyToComment(comment({ username: "Minha_Marca" }), "minha_marca")
    ).toBe(false);
  });

  it("ignora comentário vazio/whitespace", () => {
    expect(shouldReplyToComment(comment({ text: "   " }), "m")).toBe(false);
  });

  it("ignora spam com link", () => {
    expect(
      shouldReplyToComment(comment({ text: "ganhe em https://spam.io" }), "m")
    ).toBe(false);
    expect(
      shouldReplyToComment(comment({ text: "acesse www.golpe.com" }), "m")
    ).toBe(false);
  });

  it("responde mesmo sem username da conta (null)", () => {
    expect(shouldReplyToComment(comment({}), null)).toBe(true);
  });
});

describe("buildReplyPrompt", () => {
  it("inclui comentário, nicho e regras de guardrail", () => {
    const p = buildReplyPrompt({
      comment: comment({ text: "Esse chá funciona mesmo?" }),
      postCaption: "3 chás que ajudam na rotina\nlinha 2",
      niche: "emagrecimento",
      strategy: null,
    });
    expect(p).toContain("Esse chá funciona mesmo?");
    expect(p).toContain("emagrecimento");
    expect(p).toContain("NUNCA prometa resultados");
    expect(p).toContain("SKIP");
    expect(p).toContain("3 chás que ajudam na rotina");
  });

  it("injeta a voz da marca quando há estratégia", () => {
    const p = buildReplyPrompt({
      comment: comment({}),
      postCaption: null,
      niche: "x",
      strategy: {
        positioning: "A marca que simplifica",
        objective: "",
        metric: "",
        offer: { what: "", monetization: "" },
        icp: { who: "", pains: "", desires: "", transformation: "" },
        pillars: [{ name: "p", description: "" }],
        funnelMix: { topo: 70, meio: 20, fundo: 10 },
        voice: { tone: "amigo e direto", dos: ["acolher"], donts: ["jargão"] },
        kpis: ["k"],
      },
    });
    expect(p).toContain("amigo e direto");
    expect(p).toContain("A marca que simplifica");
  });
});

describe("parseReplyText", () => {
  it("retorna o texto limpo", () => {
    expect(parseReplyText("Que bom que gostou! 💚")).toBe(
      "Que bom que gostou! 💚"
    );
  });

  it("remove aspas e fences", () => {
    expect(parseReplyText('"Obrigada!"')).toBe("Obrigada!");
    expect(parseReplyText("```\nOi!\n```")).toBe("Oi!");
  });

  it("SKIP (qualquer caixa) → null", () => {
    expect(parseReplyText("SKIP")).toBeNull();
    expect(parseReplyText("skip")).toBeNull();
    expect(parseReplyText("Skip.")).toBeNull();
  });

  it("vazio → null", () => {
    expect(parseReplyText("   ")).toBeNull();
  });

  it("trunca respostas absurdamente longas", () => {
    const out = parseReplyText("a".repeat(500));
    expect(out).toHaveLength(300);
    expect(out?.endsWith("...")).toBe(true);
  });
});
