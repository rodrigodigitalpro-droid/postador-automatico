import { describe, it, expect } from "vitest";
import { edlFromContentPlan } from "../video-builder.js";
import type { ThTrecho } from "../../generation/talkinghead-planner.js";

const plan = (trechos: ThTrecho[]) => ({ hookFrase: "", trechos });

// M-68 #2 — a assinatura passou de brollCount:number para brollInputByOrdinal:
// number[] (ordinal-do-trecho-elegível → índice do input de b-roll; -1 = imagem
// faltou). [0,1,2] = 3 imagens disponíveis (inputs 0,1,2).
describe("edlFromContentPlan (F1.C — plano → EDL)", () => {
  it("face-direct→face, broll→split (com brollIndex), cobre [0,duration]", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "hook", t0: 0, t1: 4, tratamento: "face-direct", brollNeeded: false },
        { tipo: "explicacao", t0: 4, t1: 12, tratamento: "broll", brollNeeded: true, brollQuery: "canva ui" },
        { tipo: "cta", t0: 12, t1: 16, tratamento: "face-direct", brollNeeded: false },
      ]),
      16,
      [0, 1, 2]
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
      [0, 1, 2]
    );
    expect(edl[0].mode).toBe("face"); // hook forçado a face
    expect(edl[1].mode).toBe("split");
  });

  it("b-roll esgotado (menos imagens que trechos) → trecho cai para face", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "explicacao", t0: 0, t1: 5, tratamento: "broll", brollNeeded: true },
        { tipo: "demo", t0: 5, t1: 10, tratamento: "broll", brollNeeded: true },
      ]),
      10,
      [0] // só 1 imagem (ordinal 0); ordinal 1 não tem → face
    );
    expect(edl.filter((s) => s.mode === "split")).toHaveLength(1);
    expect(edl[0].mode).toBe("split");
    expect(edl[1].mode).toBe("face");
  });

  it("M-68 #2: imagem que falhou (slot -1) cai pra face SEM roubar a imagem do próximo trecho", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "explicacao", t0: 0, t1: 5, tratamento: "broll", brollNeeded: true }, // ordinal 0 — imagem FALHOU
        { tipo: "demo", t0: 5, t1: 10, tratamento: "broll", brollNeeded: true }, // ordinal 1 — imagem ok no input 0
      ]),
      10,
      [-1, 0] // ordinal 0 = -1 (falhou); ordinal 1 → input 0
    );
    expect(edl[0].mode).toBe("face"); // sem imagem própria → avatar, NÃO a imagem do demo
    expect(edl[1].mode).toBe("split");
    expect(edl[1].brollIndex).toBe(0); // demo usa a SUA imagem (input 0)
  });

  it("funde trecho curto (< min) no anterior, sem gaps", () => {
    const edl = edlFromContentPlan(
      plan([
        { tipo: "hook", t0: 0, t1: 4, tratamento: "face-direct", brollNeeded: false },
        // 0.5s curto
        { tipo: "transicao", t0: 4, t1: 4.5, tratamento: "face-direct", brollNeeded: false },
        { tipo: "cta", t0: 4.5, t1: 10, tratamento: "face-direct", brollNeeded: false },
      ]),
      10,
      []
    );
    expect(edl.length).toBeLessThanOrEqual(2);
    expect(edl[0].t0).toBe(0);
    expect(edl[edl.length - 1].t1).toBe(10);
    for (let i = 1; i < edl.length; i++) {
      expect(edl[i].t0).toBe(edl[i - 1].t1); // contíguo
    }
  });

  it("plano vazio / duração inválida → []", () => {
    expect(edlFromContentPlan(plan([]), 10, [])).toEqual([]);
    expect(
      edlFromContentPlan(
        plan([{ tipo: "hook", t0: 0, t1: 5, tratamento: "face-direct", brollNeeded: false }]),
        0,
        []
      )
    ).toEqual([]);
  });
});
