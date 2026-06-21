import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  planScenes,
  buildCaptionLinksBlock,
  SCRIPT_FORMATS,
  DEFAULT_SCRIPT_FORMAT,
  CREDIT_COST,
  REFERENCE_SCENE_COST,
  type ScriptFormat,
  type ScriptTool,
} from "./script-writer.js";

// ── Mock do SDK do Gemini (mesma técnica de gemini-client.test.ts) ──
// A 1ª chamada (grounding) e a 2ª (estruturação JSON) caem no mesmo mock.
// Por padrão devolvemos um roteiro de 6 cenas onde a Cena 1 tem flowPrompt
// COMPLETO (avatar+cenário) e as Cenas 2..N têm flowPrompt SÓ COM A FALA —
// espelhando o que o prompt agora instrui.
const mockGenerateContent = vi.fn();
const mockGetGenerativeModel = vi.fn().mockReturnValue({
  generateContent: mockGenerateContent,
});
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: mockGetGenerativeModel,
  })),
}));

const FULL_FLOW_PROMPT =
  'man, short beard, plain black t-shirt, modern home office, lapel microphone, vertical 9:16. FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: "anota estas 3 IAs gratuitas que economizam horas"';

function fakeScriptJson(sceneCount: number): string {
  const scenes = Array.from({ length: sceneCount }, (_, i) => {
    if (i === 0) {
      return {
        role: "gancho",
        fala: "anota estas 3 IAs gratuitas que economizam horas todo dia",
        cenario: "Home office moderno",
        camera: "Médio-próximo",
        roupa: "camiseta preta lisa",
        iluminacao: "Luz quente ao fundo",
        mic: "lapela",
        broll: "Screen-recording do app",
        // Cena 1: prompt COMPLETO (avatar + cenário + fala).
        flowPrompt: FULL_FLOW_PROMPT,
      };
    }
    const isLast = i === sceneCount - 1;
    return {
      role: isLast ? "cta" : i === sceneCount - 2 ? "payoff" : "ferramenta",
      fala: `fala da cena ${i + 1} com puro valor conectado na próxima`,
      cenario: "Home office moderno",
      camera: "Médio-próximo",
      roupa: "camiseta preta lisa",
      iluminacao: "Luz quente ao fundo",
      mic: "lapela",
      broll: "Screen-recording do app",
      // Cenas 2..N: flowPrompt com prefixo obrigatório (sem avatar/cenário).
      flowPrompt: `FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: "fala da cena ${i + 1} com puro valor conectado na próxima"`,
    };
  });
  return JSON.stringify({
    topic: "3 IAs gratuitas",
    hookFrase: "ANOTA ESTAS 3 IAS GRATUITAS",
    scenes,
    tools: [{ name: "NotebookLM", url: "https://notebooklm.google" }],
  });
}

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
  it("REFERENCE_SCENE_COST é 20 créditos FLAT (confirmado no Flow)", () => {
    expect(REFERENCE_SCENE_COST).toBe(20);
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

describe("generateVideoScript — duração herdada + flowPrompt 2..N só-fala", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key-for-smoke";
    // Grounding OFF: força o caminho direto pra estruturação (sem rede real).
    process.env.SCRIPT_WRITER_GROUNDING = "off";
    mockGenerateContent.mockImplementation((prompt: string) => {
      // A 2ª chamada (estruturação) embute "EXATAMENTE N CENAS"; extrai o N.
      const m = /EXATAMENTE (\d+) CENAS/.exec(String(prompt));
      const n = m ? Number(m[1]) : 6;
      return Promise.resolve({ response: { text: () => fakeScriptJson(n) } });
    });
  });

  it("TODAS as cenas têm a mesma duração = sceneDurationS (sem 8s fixo)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    // 1000 créditos → 8 cenas × Cena1=10s (plano folgado).
    const script = await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    expect(script.sceneDurationS).toBe(10);
    expect(script.scenes).toHaveLength(8);
    // Nenhuma cena sai em 8s: TODAS herdam os 10s da Cena 1.
    for (const scene of script.scenes) {
      expect(scene.durationS).toBe(10);
    }
    // Duração total = sceneCount × sceneDurationS.
    const total = script.scenes.reduce((sum, s) => sum + s.durationS, 0);
    expect(total).toBe(script.sceneCount * script.sceneDurationS);
    expect(total).toBe(80);
  });

  it("custo permanece inalterado: 8 cenas × Cena1=10s = 155 créditos", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    const script = await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    expect(script.creditsEstimated).toBe(custoReal(8, 10)); // 155
  });

  it("custo de 6 cenas × Cena1=10s = 115 créditos (orçamento justo)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    const script = await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 115,
      instagramHandle: "inteligenciafelix",
    });
    expect(script.sceneCount).toBe(6);
    expect(script.creditsEstimated).toBe(custoReal(6, 10)); // 115
  });

  it("flowPrompt das Cenas 2..N contém SÓ a fala (sem avatar/cenário)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    const script = await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    // Cena 1: prompt COMPLETO (cita avatar/cenário em inglês).
    expect(script.scenes[0].flowPrompt.toLowerCase()).toContain("black t-shirt");
    expect(script.scenes[0].flowPrompt.toLowerCase()).toContain("home office");
    // Cenas 2..N: flowPrompt NÃO repete avatar/cenário — é só a fala.
    for (const scene of script.scenes.slice(1)) {
      const fp = scene.flowPrompt.toLowerCase();
      expect(fp).not.toContain("black t-shirt");
      expect(fp).not.toContain("home office");
      expect(fp).not.toContain("lapel");
      expect(fp).not.toContain("9:16");
      // A fala da cena está no flowPrompt.
      expect(scene.flowPrompt).toContain(scene.fala);
    }
  });

  it("o prompt de estruturação instrui flowPrompt só-fala nas Cenas 2..N e duração uniforme", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    const prompts = mockGenerateContent.mock.calls.map((c) => String(c[0]));
    const structuring = prompts.find((p) => p.includes("EXATAMENTE"));
    expect(structuring).toBeDefined();
    // Instrui as Cenas 2..N a usar o prefixo obrigatório + só a fala no flowPrompt.
    expect(structuring).toContain("FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA");
    // Todas as cenas têm a mesma duração (sem "8s cada" hardcoded).
    expect(structuring).toContain("TODAS de 10s");
    expect(structuring).not.toContain("8s cada");
  });
});

// ── ROTEIRO EM LOOP (seamless loop) — toggle ORTOGONAL ao formato, default OFF ──
// Garante que: com loop=true o prompt de estruturação ganha a instrução de LOOP
// e VideoScript.loop reflete o input; com loop=false (ou omitido) NADA muda
// (sem a instrução de LOOP). As regras de CTA honesta / coerência /
// links-na-legenda continuam cobertas e VERDES nos dois caminhos (não afrouxadas).
describe("generateVideoScript — modo LOOP (seamless loop, ortogonal ao formato)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key-for-smoke";
    process.env.SCRIPT_WRITER_GROUNDING = "off";
    mockGenerateContent.mockImplementation((prompt: string) => {
      const m = /EXATAMENTE (\d+) CENAS/.exec(String(prompt));
      const n = m ? Number(m[1]) : 6;
      return Promise.resolve({ response: { text: () => fakeScriptJson(n) } });
    });
  });

  /** Pega o prompt da 2ª chamada (estruturação JSON) das chamadas mockadas. */
  function structuringPrompt(): string {
    const prompts = mockGenerateContent.mock.calls.map((c) => String(c[0]));
    const p = prompts.find((x) => x.includes("EXATAMENTE"));
    expect(p).toBeDefined();
    return p as string;
  }

  it("loop=true: o prompt de estruturação contém a instrução de LOOP (emenda gramatical)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
      loop: true,
    });
    const structuring = structuringPrompt();
    expect(structuring).toContain("FORMATO EM LOOP (ligado)");
    expect(structuring).toContain("EMENDA GRAMATICAL");
    expect(structuring).toContain("TESTE OBRIGATÓRIO");
  });

  it("loop=false: o prompt de estruturação NÃO contém a instrução de LOOP", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
      loop: false,
    });
    const structuring = structuringPrompt();
    expect(structuring).not.toContain("FORMATO EM LOOP (ligado)");
    expect(structuring).not.toContain("EMENDA GRAMATICAL");
  });

  it("loop omitido (default OFF): o prompt NÃO contém a instrução de LOOP", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    const structuring = structuringPrompt();
    expect(structuring).not.toContain("FORMATO EM LOOP (ligado)");
  });

  it("VideoScript.loop reflete o input (true/false/omitido)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    const base = {
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    } as const;

    const on = await generateVideoScript({ ...base, loop: true });
    expect(on.loop).toBe(true);

    const off = await generateVideoScript({ ...base, loop: false });
    expect(off.loop).toBe(false);

    const omitted = await generateVideoScript({ ...base });
    expect(omitted.loop).toBe(false);
  });

  it("o prompt instrui 'FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA' para Cena 1 e Cenas 2..N", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
    });
    const structuring = structuringPrompt();
    expect(structuring).toContain("FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA");
  });

  it("CTA honesta / coerência / links-na-legenda SEGUEM cobertas com loop=true (nada afrouxado)", async () => {
    const { generateVideoScript } = await import("./script-writer.js");
    await generateVideoScript({
      niche: "IA no dia a dia",
      budgetCredits: 1000,
      instagramHandle: "inteligenciafelix",
      loop: true,
    });
    const structuring = structuringPrompt();
    // A CTA continua ÚNICA e SÓ na cena final.
    expect(structuring).toContain("os links estão na legenda");
    expect(structuring).toContain("UMA ÚNICA VEZ");
    // Honestidade: nunca link na bio, nunca DM, nunca inventar URL.
    expect(structuring).toContain("link na bio");
    expect(structuring).toContain("NUNCA invente");
    // Coerência: falas conectadas / puro valor no meio (DOUTRINA_BEATS presente).
    expect(structuring).toContain("BEATS DA DOUTRINA");
  });
});
