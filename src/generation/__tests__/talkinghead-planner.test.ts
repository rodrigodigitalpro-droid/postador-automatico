import { describe, it, expect } from "vitest";
import { parseContentPlan } from "../talkinghead-planner.js";

describe("parseContentPlan (F1.C — plano de conteúdo)", () => {
  const valid = {
    hookFrase: "ANOTA ESSAS 3 IAS",
    trechos: [
      { tipo: "hook", t0: 0, t1: 4, tratamento: "face-direct", brollNeeded: false },
      { tipo: "explicacao", t0: 4, t1: 12, tratamento: "broll", brollNeeded: true, brollQuery: "canva editor ui" },
      { tipo: "cta", t0: 12, t1: 16, tratamento: "face-direct", brollNeeded: false },
    ],
  };

  it("aceita um plano válido", () => {
    const p = parseContentPlan(valid);
    expect(p).not.toBeNull();
    expect(p?.trechos).toHaveLength(3);
    expect(p?.hookFrase).toBe("ANOTA ESSAS 3 IAS");
  });

  it("brollNeeded default false; hookFrase default ''", () => {
    const p = parseContentPlan({
      trechos: [{ tipo: "explicacao", t0: 0, t1: 5, tratamento: "broll" }],
    });
    expect(p?.trechos[0].brollNeeded).toBe(false);
    expect(p?.hookFrase).toBe("");
  });

  it("aceita brollDomain no trecho de b-roll (F2 — UI real)", () => {
    const p = parseContentPlan({
      trechos: [
        {
          tipo: "explicacao",
          t0: 0,
          t1: 6,
          tratamento: "broll",
          brollNeeded: true,
          brollQuery: "canva ui",
          brollDomain: "canva.com",
        },
      ],
    });
    expect(p?.trechos[0].brollDomain).toBe("canva.com");
  });

  it("rejeita tipo/tratamento inválido → null", () => {
    expect(
      parseContentPlan({ trechos: [{ tipo: "x", t0: 0, t1: 5, tratamento: "broll" }] })
    ).toBeNull();
    expect(
      parseContentPlan({ trechos: [{ tipo: "hook", t0: 0, t1: 5, tratamento: "y" }] })
    ).toBeNull();
  });

  it("rejeita trechos vazio / payload não-objeto → null", () => {
    expect(parseContentPlan({ trechos: [] })).toBeNull();
    expect(parseContentPlan(null)).toBeNull();
    expect(parseContentPlan("nope")).toBeNull();
  });
});
