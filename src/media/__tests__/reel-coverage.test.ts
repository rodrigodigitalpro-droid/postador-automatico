// M-127 #cobertura-total — testes PUROS da régua de cobertura visual do reel v5
// (reel-coverage.ts). Sem rede: validam só a DECISÃO que mata o "carrossel em
// movimento" (toda cena de conteúdo precisa de vídeo/imagem real) e o
// kill-switch que religa a régua antiga (metade + wordmark).
import { describe, it, expect } from "vitest";
import {
  assessReelCoverage,
  requireFullCoverage,
} from "../reel-coverage.js";
import type { AnimScene } from "../reel-template.js";

/** Cena mínima só com os campos que a régua olha. */
const scene = (
  v: Partial<Pick<AnimScene, "video" | "image" | "wordmark">> = {}
): Pick<AnimScene, "video" | "image" | "wordmark"> => ({ ...v });

describe("requireFullCoverage (M-127 — kill-switch)", () => {
  it("default ON (env ausente) — o mandato vale sem configurar nada", () => {
    expect(requireFullCoverage(undefined)).toBe(true);
  });

  it("'off' desliga (recuo rápido pra régua antiga)", () => {
    expect(requireFullCoverage("off")).toBe(false);
    expect(requireFullCoverage(" OFF ")).toBe(false);
  });

  it("qualquer outro valor mantém ligado (só 'off' desliga — convenção dos vizinhos)", () => {
    expect(requireFullCoverage("on")).toBe(true);
    expect(requireFullCoverage("")).toBe(true);
    expect(requireFullCoverage("true")).toBe(true);
  });
});

describe("assessReelCoverage — régua TOTAL (M-127, default)", () => {
  it("aprova quando TODA cena de conteúdo tem vídeo ou imagem", () => {
    const scenes = [
      scene(), // capa (fora da régua)
      scene({ video: "/tmp/a.mp4" }),
      scene({ image: "data:image/png;base64,x" }),
      scene({ video: "/tmp/b.mp4" }),
      scene(), // CTA (fora da régua)
    ];
    const v = assessReelCoverage(scenes, true);
    expect(v.ok).toBe(true);
    expect(v.rule).toBe("total");
    expect(v.withProof).toBe(3);
    expect(v.total).toBe(3);
    expect(v.missing).toEqual([]);
  });

  it("QUALQUER cena de conteúdo sem mídia real reprova (era o 'slide' no meio do reel)", () => {
    const scenes = [
      scene(),
      scene({ video: "/tmp/a.mp4" }),
      scene(), // gradiente puro — o slide estático que o mandato veta
      scene({ image: "data:x" }),
      scene(),
    ];
    const v = assessReelCoverage(scenes, true);
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual([2]); // índice ORIGINAL da cena furada (log acionável)
    expect(v.withProof).toBe(2);
    expect(v.total).toBe(3);
  });

  it("wordmark NÃO conta como prova na régua total (tipografia não é mídia)", () => {
    const scenes = [
      scene(),
      scene({ wordmark: "Canva" }),
      scene({ video: "/tmp/a.mp4" }),
      scene(),
    ];
    const v = assessReelCoverage(scenes, true);
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual([1]);
  });

  it("n<=2 (só capa+CTA): não há claim a provar — régua não se aplica", () => {
    expect(assessReelCoverage([scene(), scene()], true).ok).toBe(true);
    expect(assessReelCoverage([scene()], true).ok).toBe(true);
    expect(assessReelCoverage([], true).ok).toBe(true);
    expect(assessReelCoverage([scene(), scene()], true).total).toBe(0);
  });

  it("capa e CTA sem visual nunca reprovam (a régua só olha o miolo)", () => {
    const scenes = [scene(), scene({ video: "v.mp4" }), scene()];
    expect(assessReelCoverage(scenes, true).ok).toBe(true);
  });
});

describe("assessReelCoverage — régua METADE (env off, legado M-112)", () => {
  it("aprova com metade ou mais das cenas de conteúdo provadas", () => {
    const scenes = [
      scene(),
      scene({ video: "v.mp4" }),
      scene({ wordmark: "Canva" }), // wordmark CONTA na régua antiga
      scene(), // sem prova — mas 2/3 >= metade
      scene(),
    ];
    const v = assessReelCoverage(scenes, false);
    expect(v.ok).toBe(true);
    expect(v.rule).toBe("metade");
    expect(v.withProof).toBe(2);
    expect(v.total).toBe(3);
  });

  it("reprova quando MENOS da metade tem prova (comportamento M-112 preservado)", () => {
    const scenes = [
      scene(),
      scene({ image: "data:x" }),
      scene(),
      scene(),
      scene(),
      scene(),
    ];
    // 1 de 4 cenas de conteúdo com prova → 1*2 < 4 → reprova
    const v = assessReelCoverage(scenes, false);
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual([2, 3, 4]);
  });

  it("exatamente metade passa (2*2 >= 4 — mesma fronteira do M-112)", () => {
    const scenes = [
      scene(),
      scene({ video: "v.mp4" }),
      scene({ wordmark: "Notion" }),
      scene(),
      scene(),
      scene(),
    ];
    expect(assessReelCoverage(scenes, false).ok).toBe(true);
  });
});
