import { describe, it, expect } from "vitest";
import {
  pickEditorial,
  type Strategy,
} from "../editorial-planner.js";

const baseStrategy: Strategy = {
  positioning: "A marca que destrava resultados reais",
  objective: "Vender o mentoria de 12 semanas",
  metric: "30 vendas/mês",
  offer: { what: "Mentoria 12 semanas", monetization: "ticket alto", ticket: "R$2k" },
  icp: {
    who: "Empreendedor iniciante",
    pains: "Sem clareza de estratégia",
    desires: "Faturamento previsível",
    transformation: "De caos a sistema",
  },
  pillars: [
    { name: "Estratégia", description: "Frameworks de marca" },
    { name: "Bastidores", description: "Rotina e prova social" },
    { name: "Oferta", description: "Convite direto" },
  ],
  funnelMix: { topo: 70, meio: 20, fundo: 10 },
  voice: { tone: "direto", dos: ["ser específico"], donts: ["clichês"] },
  kpis: ["alcance", "salvamentos", "vendas"],
};

/** RNG determinístico que devolve uma fila de valores. */
function seqRng(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}

describe("pickEditorial — escolha de etapa", () => {
  it("escolhe 'topo' quando o primeiro rng cai na faixa de topo", () => {
    // funnelMix 70/20/10 → total 100; point = 0.1*100 = 10 < 70 → topo
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.1, 0]) });
    expect(pick.stage).toBe("topo");
  });

  it("escolhe 'meio' na faixa intermediária", () => {
    // point = 0.8*100 = 80; 80 >= 70 e < 90 → meio
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.8, 0]) });
    expect(pick.stage).toBe("meio");
  });

  it("escolhe 'fundo' na faixa final", () => {
    // point = 0.95*100 = 95; 95 >= 90 → fundo
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.95, 0]) });
    expect(pick.stage).toBe("fundo");
  });

  it("trata funnelMix como pesos (não exige soma 100)", () => {
    const s: Strategy = { ...baseStrategy, funnelMix: { topo: 1, meio: 1, fundo: 2 } };
    // total 4; point = 0.6*4 = 2.4; 2.4 >= 2 (topo+meio) → fundo
    const pick = pickEditorial(s, { rng: seqRng([0.6, 0]) });
    expect(pick.stage).toBe("fundo");
  });

  it("respeita a distribuição do mix ao longo de muitas amostras", () => {
    const counts = { topo: 0, meio: 0, fundo: 0 };
    const n = 3000;
    for (let i = 0; i < n; i++) {
      const r = i / n; // varre [0,1) uniformemente
      const pick = pickEditorial(baseStrategy, { rng: seqRng([r, 0]) });
      counts[pick.stage]++;
    }
    // 70/20/10 com tolerância
    expect(counts.topo / n).toBeGreaterThan(0.65);
    expect(counts.topo / n).toBeLessThan(0.75);
    expect(counts.meio / n).toBeGreaterThan(0.15);
    expect(counts.fundo / n).toBeGreaterThan(0.05);
  });

  it("cai em 'topo' quando o mix é inválido (soma <= 0)", () => {
    const s: Strategy = { ...baseStrategy, funnelMix: { topo: 0, meio: 0, fundo: 0 } };
    const pick = pickEditorial(s, { rng: seqRng([0.99, 0.99]) });
    expect(pick.stage).toBe("topo");
  });
});

describe("pickEditorial — escolha de pilar", () => {
  it("retorna um pilar válido da estratégia", () => {
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0, 0]) });
    expect(baseStrategy.pillars.map((p) => p.name)).toContain(pick.pillar);
  });

  it("evita o pilar repetido quando avoidPillar é informado e há alternativa", () => {
    // rng do pilar = 0 → primeiro candidato; com avoidPillar='Estratégia',
    // os candidatos passam a ser ['Bastidores','Oferta'] → 'Bastidores'.
    const pick = pickEditorial(baseStrategy, {
      rng: seqRng([0, 0]),
      avoidPillar: "Estratégia",
    });
    expect(pick.pillar).not.toBe("Estratégia");
    expect(pick.pillar).toBe("Bastidores");
  });

  it("usa o pilar mesmo se for o único, ignorando avoidPillar sem alternativa", () => {
    const s: Strategy = {
      ...baseStrategy,
      pillars: [{ name: "Único", description: "só esse" }],
    };
    const pick = pickEditorial(s, { rng: seqRng([0, 0]), avoidPillar: "Único" });
    expect(pick.pillar).toBe("Único");
  });
});

describe("pickEditorial — pesos de pilar (Fase 3)", () => {
  it("privilegia o pilar de maior peso ao longo de muitas amostras", () => {
    const counts: Record<string, number> = {
      Estratégia: 0,
      Bastidores: 0,
      Oferta: 0,
    };
    const n = 3000;
    // Pesos: Oferta domina (2.0) vs 0.5 dos demais.
    const pillarWeights = { Estratégia: 0.5, Bastidores: 0.5, Oferta: 2.0 };
    for (let i = 0; i < n; i++) {
      const r = i / n;
      // 1º rng (etapa) fixo; 2º rng (pilar) varre [0,1).
      const pick = pickEditorial(baseStrategy, {
        rng: seqRng([0, r]),
        pillarWeights,
      });
      counts[pick.pillar]++;
    }
    // Oferta (peso 2.0 de um total 3.0) ≈ 66%.
    expect(counts.Oferta / n).toBeGreaterThan(0.6);
    expect(counts.Estratégia / n).toBeLessThan(0.25);
  });

  it("seleção uniforme quando pillarWeights ausente", () => {
    // rng=0 → primeiro candidato (uniforme).
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0, 0]) });
    expect(pick.pillar).toBe("Estratégia");
  });

  it("peso 0 exclui o pilar da escolha ponderada", () => {
    const pick = pickEditorial(baseStrategy, {
      rng: seqRng([0, 0]),
      pillarWeights: { Estratégia: 0, Bastidores: 1, Oferta: 1 },
    });
    expect(pick.pillar).not.toBe("Estratégia");
  });

  it("cai em uniforme quando todos os pesos somam 0", () => {
    const pick = pickEditorial(baseStrategy, {
      rng: seqRng([0, 0]),
      pillarWeights: { Estratégia: 0, Bastidores: 0, Oferta: 0 },
    });
    expect(baseStrategy.pillars.map((p) => p.name)).toContain(pick.pillar);
  });
});

describe("pickEditorial — intenção coerente com a etapa", () => {
  it("topo → autoridade/valor educacional", () => {
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.1, 0]) });
    expect(pick.intent).toBe("autoridade/valor educacional");
  });

  it("meio → conexão / prova social / quebra de objeção", () => {
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.8, 0]) });
    expect(pick.intent).toBe("conexão / prova social / quebra de objeção");
  });

  it("fundo → oferta com CTA direto", () => {
    const pick = pickEditorial(baseStrategy, { rng: seqRng([0.95, 0]) });
    expect(pick.intent).toBe("oferta com CTA direto");
  });
});
