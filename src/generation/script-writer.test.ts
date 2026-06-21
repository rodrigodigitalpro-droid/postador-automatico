import { describe, it, expect } from "vitest";
import {
  planScenes,
  buildCaptionLinksBlock,
  SCRIPT_FORMATS,
  DEFAULT_SCRIPT_FORMAT,
  CREDIT_COST,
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

describe("planScenes", () => {
  it("prefere cenas mais longas quando o orçamento é folgado", () => {
    const plan = planScenes(1000);
    expect(plan.sceneDurationS).toBe(10);
    expect(plan.sceneCount).toBe(8);
    expect(plan.creditsEstimated).toBe(8 * CREDIT_COST[10]);
    expect(plan.creditsEstimated).toBeLessThanOrEqual(1000);
  });

  it("reduz a duração quando o orçamento aperta (6 × 4s cabe em 42)", () => {
    // 6 cenas × 4s = 42 créditos é a maior combinação que cabe em 42.
    const plan = planScenes(42);
    expect(plan.sceneDurationS).toBe(4);
    expect(plan.sceneCount).toBe(6);
    expect(plan.creditsEstimated).toBe(6 * CREDIT_COST[4]);
    expect(plan.creditsEstimated).toBeLessThanOrEqual(42);
  });

  it("cai no roteiro mínimo (6 × 4s) quando o orçamento é insuficiente", () => {
    // Nenhuma combinação cabe num orçamento de 1 crédito → fallback mínimo.
    const plan = planScenes(1);
    expect(plan).toEqual({
      sceneCount: 6,
      sceneDurationS: 4,
      creditsEstimated: 6 * CREDIT_COST[4],
    });
  });
});
