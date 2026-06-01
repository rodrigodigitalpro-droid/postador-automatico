import { describe, it, expect } from "vitest";
import {
  computePerformanceProfile,
  type PostPerformance,
} from "../performance-analyzer.js";

function post(p: Partial<PostPerformance>): PostPerformance {
  return {
    pillar: null,
    stage: null,
    format: null,
    reach: null,
    likes: null,
    comments: null,
    saves: null,
    shares: null,
    ...p,
  };
}

describe("computePerformanceProfile", () => {
  it("retorna perfil vazio sem publicações analisáveis", () => {
    const profile = computePerformanceProfile([]);
    expect(profile.totalAnalyzed).toBe(0);
    expect(profile.topPillars).toEqual([]);
    expect(profile.pillarWeights).toEqual({});
  });

  it("ignora posts sem nenhuma métrica conhecida", () => {
    const profile = computePerformanceProfile([
      post({ pillar: "A" }), // tudo null → não analisável
    ]);
    expect(profile.totalAnalyzed).toBe(0);
  });

  it("ranqueia pilares pela taxa média de engajamento", () => {
    const posts = [
      // Pilar A: engajamento alto (100 inter / 1000 reach = 0.1)
      post({ pillar: "A", reach: 1000, likes: 100 }),
      // Pilar B: engajamento baixo (10 inter / 1000 reach = 0.01)
      post({ pillar: "B", reach: 1000, likes: 10 }),
    ];
    const profile = computePerformanceProfile(posts);
    expect(profile.totalAnalyzed).toBe(2);
    expect(profile.topPillars[0]).toBe("A");
    expect(profile.topPillars[1]).toBe("B");
  });

  it("dá peso maior ao pilar de melhor performance", () => {
    const posts = [
      post({ pillar: "A", reach: 1000, likes: 200 }), // 0.2
      post({ pillar: "B", reach: 1000, likes: 20 }), // 0.02
    ];
    const profile = computePerformanceProfile(posts);
    expect(profile.pillarWeights["A"]).toBeGreaterThan(
      profile.pillarWeights["B"]
    );
  });

  it("limita os pesos ao intervalo [0.5, 2.0]", () => {
    const posts = [
      post({ pillar: "Top", reach: 100, likes: 100 }), // taxa 1.0
      post({ pillar: "Low", reach: 10000, likes: 1 }), // taxa ~0.0001
    ];
    const profile = computePerformanceProfile(posts);
    for (const w of Object.values(profile.pillarWeights)) {
      expect(w).toBeGreaterThanOrEqual(0.5);
      expect(w).toBeLessThanOrEqual(2.0);
    }
  });

  it("agrega por formato e por etapa", () => {
    const posts = [
      post({ format: "carousel", stage: "topo", reach: 500, likes: 50 }),
      post({ format: "image", stage: "fundo", reach: 500, likes: 5 }),
    ];
    const profile = computePerformanceProfile(posts);
    expect(profile.byFormat.map((s) => s.key).sort()).toEqual([
      "carousel",
      "image",
    ]);
    expect(profile.byStage.map((s) => s.key).sort()).toEqual(["fundo", "topo"]);
    expect(profile.topFormats[0]).toBe("carousel");
  });

  it("conta posts sem pilar para formato mas não para pesos de pilar", () => {
    const posts = [
      post({ format: "image", reach: 100, likes: 10 }), // sem pilar
    ];
    const profile = computePerformanceProfile(posts);
    expect(profile.totalAnalyzed).toBe(1);
    expect(profile.byFormat).toHaveLength(1);
    expect(profile.pillarWeights).toEqual({});
  });

  it("considera analisável um post só com reach", () => {
    const profile = computePerformanceProfile([
      post({ pillar: "A", reach: 500 }),
    ]);
    expect(profile.totalAnalyzed).toBe(1);
  });
});
