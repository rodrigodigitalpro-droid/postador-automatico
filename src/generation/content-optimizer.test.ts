import { describe, it, expect, vi } from "vitest";
import {
  shouldReplace,
  optimizeContent,
  type OptimizeConfig,
} from "./content-optimizer.js";
import type { GeneratedContent } from "../schemas/generated-content.js";

/** Fixture mínima válida; `tag` identifica qual versão venceu o loop. */
function content(tag: string): GeneratedContent {
  return {
    format: "image",
    script: `script ${tag}`,
    caption: `caption ${tag}`,
    hashtags: ["#a", "#b", "#c", "#d", "#e"],
  } as GeneratedContent;
}

const CONFIG: OptimizeConfig = { maxRounds: 3, margin: 2, patience: 1 };

describe("shouldReplace", () => {
  it("aceita o candidato só quando supera o melhor PELA margem", () => {
    expect(shouldReplace(78, 75, 2)).toBe(true); // 78 > 77
    expect(shouldReplace(77, 75, 2)).toBe(false); // empate na margem
    expect(shouldReplace(76, 75, 2)).toBe(false);
    expect(shouldReplace(74, 75, 2)).toBe(false); // pior
  });
});

describe("optimizeContent", () => {
  it("itera mantendo a melhor versão e registra a trajetória", async () => {
    const scores = [60, 75, 85, 85];
    let si = 0;
    const score = vi.fn(async () => ({ score: scores[si++], notes: "n" }));
    let ri = 0;
    const refine = vi.fn(async () => content(`v${++ri}`));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.trajectory).toEqual([60, 75, 85, 85]);
    expect(res.score).toBe(85);
    expect(res.content.caption).toBe("caption v2"); // v2 atingiu o teto; v3 empatou
  });

  it("para no primeiro round sem ganho (plateau) e mantém o melhor", async () => {
    const score = vi.fn(async () => ({ score: 70, notes: "n" }));
    const refine = vi.fn(async () => content("v"));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.trajectory).toEqual([70, 70]);
    expect(res.content.caption).toBe("caption draft"); // manteve o rascunho original
    expect(refine).toHaveBeenCalledTimes(1);
  });

  it("não regride para uma reescrita pior", async () => {
    const scores = [60, 90, 50];
    let i = 0;
    const score = vi.fn(async () => ({ score: scores[i++], notes: "n" }));
    let r = 0;
    const refine = vi.fn(async () => content(`v${++r}`));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.score).toBe(90);
    expect(res.content.caption).toBe("caption v1");
  });

  it("sem nota inicial cai para 1 refino simples e nota null", async () => {
    const score = vi.fn(async () => null);
    const refine = vi.fn(async () => content("refined"));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.score).toBeNull();
    expect(res.trajectory).toEqual([]);
    expect(res.content.caption).toBe("caption refined");
    expect(refine).toHaveBeenCalledTimes(1);
    expect(refine).toHaveBeenCalledWith(expect.anything(), ""); // crítica vazia
  });

  it("mantém o melhor quando o avaliador some no meio do loop", async () => {
    const seq: Array<{ score: number; notes: string } | null> = [
      { score: 60, notes: "n" },
      null,
    ];
    let i = 0;
    const score = vi.fn(async () => seq[i++]);
    const refine = vi.fn(async () => content("v1"));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.trajectory).toEqual([60]);
    expect(res.score).toBe(60);
    expect(res.content.caption).toBe("caption draft");
  });

  it("passa a crítica (notes) do gate para a reescrita", async () => {
    const score = vi.fn(async () => ({ score: 60, notes: "CTA fraco" }));
    const refine = vi.fn(async () => content("v1"));

    await optimizeContent(content("draft"), score, refine, {
      maxRounds: 1,
      margin: 2,
      patience: 1,
    });

    expect(refine).toHaveBeenCalledWith(expect.anything(), "CTA fraco");
  });

  it("respeita o teto de rounds (não otimiza além do cap)", async () => {
    const scores = [10, 20, 30, 40];
    let i = 0;
    const score = vi.fn(async () => ({ score: scores[i++], notes: "n" }));
    let r = 0;
    const refine = vi.fn(async () => content(`v${++r}`));

    const res = await optimizeContent(content("draft"), score, refine, {
      maxRounds: 2,
      margin: 0,
      patience: 99, // não para por plateau — só pelo teto
    });

    expect(refine).toHaveBeenCalledTimes(2);
    expect(res.trajectory).toEqual([10, 20, 30]);
    expect(res.content.caption).toBe("caption v2");
  });

  it("maxRounds=0 pontua mas não reescreve", async () => {
    const score = vi.fn(async () => ({ score: 50, notes: "n" }));
    const refine = vi.fn(async () => content("nao-roda"));

    const res = await optimizeContent(content("draft"), score, refine, {
      maxRounds: 0,
      margin: 2,
      patience: 1,
    });

    expect(res.score).toBe(50);
    expect(res.trajectory).toEqual([50]);
    expect(res.content.caption).toBe("caption draft");
    expect(refine).not.toHaveBeenCalled();
  });

  it("mantém o melhor quando o refino lança", async () => {
    const score = vi.fn(async () => ({ score: 80, notes: "n" }));
    const refine = vi.fn(async () => {
      throw new Error("boom");
    });

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(res.score).toBe(80);
    expect(res.trajectory).toEqual([80]);
    expect(res.content.caption).toBe("caption draft");
  });
  it("M-221 — nota inicial acima do limite devolve o rascunho sem refinar", async () => {
    const score = vi.fn(async () => ({ score: 80, notes: "ok" }));
    const refine = vi.fn(async () => content("nao-roda"));

    const res = await optimizeContent(content("draft"), score, refine, {
      ...CONFIG,
      skipAtOrAbove: 75,
    });

    expect(refine).toHaveBeenCalledTimes(0);
    expect(score).toHaveBeenCalledTimes(1);
    expect(res.content.caption).toBe("caption draft");
    expect(res.score).toBe(80);
    expect(res.notes).toBe("ok");
    expect(res.trajectory).toEqual([80]);
  });

  it("M-221 — nota inicial abaixo do limite segue refinando", async () => {
    const scores = [70, 85];
    let si = 0;
    const score = vi.fn(async () => ({ score: scores[si++], notes: "n" }));
    const refine = vi.fn(async () => content("v1"));

    const res = await optimizeContent(content("draft"), score, refine, {
      maxRounds: 1,
      margin: 2,
      patience: 1,
      skipAtOrAbove: 75,
    });

    expect(refine).toHaveBeenCalledTimes(1);
    expect(res.content.caption).toBe("caption v1");
  });

  it("M-221 — sem skipAtOrAbove mantém o comportamento atual (refina mesmo com nota alta)", async () => {
    const scores = [95, 95];
    let si = 0;
    const score = vi.fn(async () => ({ score: scores[si++], notes: "n" }));
    const refine = vi.fn(async () => content("v1"));

    const res = await optimizeContent(content("draft"), score, refine, CONFIG);

    expect(refine).toHaveBeenCalledTimes(1);
    expect(res.trajectory).toEqual([95, 95]);
    expect(res.content.caption).toBe("caption draft");
  });
});
