import { describe, it, expect } from "vitest";
import { edlFromContentPlan } from "../video-builder.js";
import type { ThTrecho } from "../../generation/talkinghead-planner.js";

const plan = (trechos: ThTrecho[]) => ({ hookFrase: "", trechos });

describe("edlFromContentPlan (F1.C — plano → EDL)", () => {
  it("face-direct→face, broll→split (com brollIndex), cobre [0,duration]", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "hook", t0: 0, t1: 4, tratamento: "face-direct", brollNeeded: false },
        { tipo: "explicacao", t0: 4, t1: 12, tratamento: "broll", brollNeeded: true, brollQuery: "canva ui" },
        { tipo: "cta", t0: 12, t1: 16, tratamento: "face-direct", brollNeeded: false },
      ]),
      16,
      3
    );
    expect(edl).toHaveLength(3);
    expect(edl[0].mode).toBe("face");
    expect(edl[1].mode).toBe("split");
    expect(edl[1].brollIndex).toBe(0);
    expect(edl[2].mode).toBe("face");
    expect(edl[0].t0).toBe(0);
    expect(edl[edl.length - 1].t1).toBe(16);
  });

  it("hook/cta NUNCA recebem b-roll mesmo se o LLM marcar (regra dura)", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "hook", t0: 0, t1: 5, tratamento: "broll", brollNeeded: true, brollQuery: "x" },
        { tipo: "explicacao", t0: 5, t1: 10, tratamento: "broll", brollNeeded: true },
      ]),
      10,
      3
    );
    expect(edl[0].mode).toBe("face"); // hook forçado a face
    expect(edl[1].mode).toBe("split");
  });

  it("b-roll esgotado → trecho cai para face", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "explicacao", t0: 0, t1: 5, tratamento: "broll", brollNeeded: true },
        { tipo: "demo", t0: 5, t1: 10, tratamento: "broll", brollNeeded: true },
      ]),
      10,
      1 // só 1 b-roll disponível
    );
    expect(edl.filter((s) => s.mode === "split")).toHaveLength(1);
  });

  it("funde trecho curto (< min) no anterior, sem gaps", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "hook", t0: 0, t1: 4, tratamento: "face-direct" },
        { tipo: "transicao", t0: 4, t1: 4.5, tratamento: "face-direct" }, // 0.5s curto
        { tipo: "cta", t0: 4.5, t1: 10, tratamento: "face-direct" },
      ]),
      10,
      0
    );
    expect(edl.length).toBeLessThanOrEqual(2);
    expect(edl[0].t0).toBe(0);
    expect(edl[edl.length - 1].t1).toBe(10);
    for (let i = 1; i < edl.length; i++) {
      expect(edl[i].t0).toBe(edl[i - 1].t1); // contíguo
    }
  });

  it("plano vazio / duração inválida → []", () => {
    expect(edlFromContentPlan(plan([]), 10, 3)).toEqual([]);
    expect(
      edlFromContentPlan(
        plan([{ tipo: "hook", t0: 0, t1: 5, tratamento: "face-direct" }]),
        0,
        3
      )
    ).toEqual([]);
  });
});
