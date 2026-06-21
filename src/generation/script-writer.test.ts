import { describe, it, expect } from "vitest";
import {
  planScenes,
  buildCaptionLinksBlock,
  SCRIPT_FORMATS,
  DEFAULT_SCRIPT_FORMAT,
  CREDIT_COST,
  REFERENCE_SCENE_COST,
  REFERENCE_SCENE_DURATION_S,
  type ScriptFormat,
  type ScriptTool,
} from "./script-writer.js";

// Roteirista v2 — testes da superfície pura e determinística do roteirista.
// O caminho com IA (generateVideoScript) faz chamadas de rede e não é testado
// aqui; cobrimos o planejador de cenas e o CONTRATO da rotação de formato, que
// é o coração da MELHORIA 1 (variar o formato).

describe("SCRIPT_FORMATS", () => {
  it("lista os 5 formatos na ordem da rotação", () => {
    expect([...SCRIPT_FORMATS]).toEqual([
      "ferramentas",
      "tutorial",
      "erro",
      "mito",
      "noticia",
    ]);
  });

  it("o default é 'ferramentas' (compat. com roteiros legados)", () => {
    expect(DEFAULT_SCRIPT_FORMAT).toBe("ferramentas");
    expect(SCRIPT_FORMATS).toContain(DEFAULT_SCRIPT_FORMAT);
  });
});

describe("rotação determinística de formato (formatos[scriptsThisMonth % 5])", () => {
  // Reproduz a fórmula usada na task (video-script-task.ts): o índice é o total
  // de roteiros gerados no mês. Garante que cicla e não pula formatos.
  function rotate(scriptsThisMonth: number): ScriptFormat {
    return SCRIPT_FORMATS[scriptsThisMonth % SCRIPT_FORMATS.length];
  }

  it("cicla ferramentas→tutorial→erro→mito→noticia nos primeiros 5", () => {
    expect([0, 1, 2, 3, 4].map(rotate)).toEqual([
      "ferramentas",
      "tutorial",
      "erro",
      "mito",
      "noticia",
    ]);
  });

  it("volta a 'ferramentas' no 6º roteiro (índice 5)", () => {
    expect(rotate(5)).toBe("ferramentas");
    expect(rotate(10)).toBe("ferramentas");
  });

  it("cobre os 5 formatos a cada 5 roteiros (sem repetir dentro do ciclo)", () => {
    const cycle = [12, 13, 14, 15, 16].map(rotate);
    expect(new Set(cycle).size).toBe(5);
  });
});

describe("buildCaptionLinksBlock — links reais na legenda (caminho honesto)", () => {
  it("monta o bloco 🔗 só com ferramentas que têm link real", () => {
    const tools: ScriptTool[] = [
      { name: "NotebookLM", url: "https://notebooklm.google" },
      { name: "Suno", url: "https://suno.com" },
    ];
    const block = buildCaptionLinksBlock(tools);
    expect(block).toBe(
      "🔗 Ferramentas do vídeo:\n• NotebookLM → https://notebooklm.google\n• Suno → https://suno.com"
    );
  });

  it("ignora ferramentas sem link (NUNCA fabrica URL)", () => {
    const tools: ScriptTool[] = [
      { name: "NotebookLM", url: "https://notebooklm.google" },
      { name: "FerramentaSemLink", url: "" },
    ];
    const block = buildCaptionLinksBlock(tools);
    expect(block).toContain("NotebookLM → https://notebooklm.google");
    expect(block).not.toContain("FerramentaSemLink");
  });

  it("devolve '' quando não há nenhum link real (CTA puro de engajamento)", () => {
    expect(buildCaptionLinksBlock([])).toBe("");
    expect(buildCaptionLinksBlock([{ name: "X", url: "" }])).toBe("");
  });
});

// Fórmula do modelo real: Cena 1 pelo tabela base, Cenas 2..N a 20 créditos cada.
function custoReal(n: number, durCena1: number): number {
  return CREDIT_COST[durCena1] + (n - 1) * REFERENCE_SCENE_COST;
}

describe("constantes do modelo real de encadeamento", () => {
  it("REFERENCE_SCENE_COST é 20 créditos (confirmado no Flow)", () => {
    expect(REFERENCE_SCENE_COST).toBe(20);
  });

  it("REFERENCE_SCENE_DURATION_S é 8s (duração forçada pelo Flow em modo referência)", () => {
    expect(REFERENCE_SCENE_DURATION_S).toBe(8);
  });

  it("REFERENCE_SCENE_COST > CREDIT_COST[8] (encadeado custa mais que text-to-video base)", () => {
    // Garante que o modelo real nunca subestima o custo.
    expect(REFERENCE_SCENE_COST).toBeGreaterThan(CREDIT_COST[8]);
  });
});

describe("planScenes — modelo real de custo (Cena 1 base + Cenas 2..N a 20 créditos)", () => {
  it("prefere Cena 1 mais longa quando o orçamento é folgado (1000 créditos)", () => {
    // Com 1000 créditos: 8 cenas, Cena1=10s → 15 + 7×20 = 155 créditos (cabe).
    const plan = planScenes(1000);
    expect(plan.sceneDurationS).toBe(10);
    expect(plan.sceneCount).toBe(8);
    expect(plan.creditsEstimated).toBe(custoReal(8, 10));
    expect(plan.creditsEstimated).toBeLessThanOrEqual(1000);
  });

  it("exemplo numérico — 6 cenas com Cena1=10s custa 15 + 5×20 = 115 créditos", () => {
    expect(custoReal(6, 10)).toBe(115);
  });

  it("exemplo numérico — 8 cenas com Cena1=10s custa 15 + 7×20 = 155 créditos", () => {
    expect(custoReal(8, 10)).toBe(155);
  });

  it("planScenes(115) retorna 6 cenas, Cena1=10s, estimativa=115", () => {
    // 6 cenas, Cena1-10s = 15 + 5×20 = 115 → cabe exatamente.
    const plan = planScenes(115);
    expect(plan.sceneCount).toBe(6);
    expect(plan.sceneDurationS).toBe(10);
    expect(plan.creditsEstimated).toBe(115);
  });

  it("planScenes(155) retorna 8 cenas, Cena1=10s, estimativa=155", () => {
    // 8 cenas, Cena1-10s = 15 + 7×20 = 155 → cabe exatamente.
    const plan = planScenes(155);
    expect(plan.sceneCount).toBe(8);
    expect(plan.sceneDurationS).toBe(10);
    expect(plan.creditsEstimated).toBe(155);
  });

  it("reduz a duração da Cena 1 quando o orçamento aperta", () => {
    // Com 100 créditos: 8×10s = 155 (não cabe), 7×10s = 135 (não cabe),
    // 6×10s = 115 (não cabe), 8×8s = 12+7×20 = 152 (não cabe),
    // 7×8s = 12+6×20 = 132 (não cabe), 6×8s = 12+5×20 = 112 (não cabe),
    // 8×6s = 10+7×20 = 150 (não cabe), 7×6s = 10+6×20 = 130 (não cabe),
    // 6×6s = 10+5×20 = 110 (não cabe), 8×4s = 7+7×20 = 147 (não cabe),
    // 7×4s = 7+6×20 = 127 (não cabe), 6×4s = 7+5×20 = 107 (não cabe) → fallback.
    // Portanto com 100 créditos vai pro fallback (6 cenas, Cena1=4s).
    const plan = planScenes(100);
    expect(plan.sceneCount).toBe(6);
    expect(plan.sceneDurationS).toBe(4);
    expect(plan.creditsEstimated).toBe(custoReal(6, 4)); // 7 + 5×20 = 107
  });

  it("cai no fallback mínimo (6 cenas, Cena1=4s) quando o orçamento é insuficiente", () => {
    // Nenhuma combinação cabe num orçamento de 1 crédito → fallback mínimo.
    const plan = planScenes(1);
    const fallbackCusto = CREDIT_COST[4] + 5 * REFERENCE_SCENE_COST; // 7 + 100 = 107
    expect(plan).toEqual({
      sceneCount: 6,
      sceneDurationS: 4,
      creditsEstimated: fallbackCusto,
    });
  });

  it("estimativa nunca subestima o custo real (creditsEstimated >= custo real)", () => {
    // Testa múltiplos orçamentos: a estimativa devolvida deve sempre ser o custo real,
    // nunca menor (o modelo antigo subestimava porque ignorava o custo de referência).
    for (const budget of [107, 112, 115, 130, 132, 155, 500, 1000]) {
      const plan = planScenes(budget);
      const real = custoReal(plan.sceneCount, plan.sceneDurationS);
      expect(plan.creditsEstimated).toBe(real);
      expect(plan.creditsEstimated).toBeLessThanOrEqual(budget);
    }
  });
});
