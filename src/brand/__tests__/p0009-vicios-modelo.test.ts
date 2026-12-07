// P-0009 — skills do cofre na conferência (anti-ia, headlines, ganchos) e o
// modelo da escrita como parâmetro (pedido do dono, 06/12).
import { describe, it, expect, afterEach } from "vitest";
import { ganchoSemEspecificidade, viciosDeIA, REGRAS_ANTI_IA_PROMPT } from "../vicios-ia.js";
import { modeloDaEscrita, promptThreadsDemo } from "../redacao.js";
import { promptCarrosselDemo } from "../carrossel-demo.js";
import { PAUTAS_CARROSSEL_ETAPA_2, PAUTAS_ETAPA_1 } from "../pautas.js";

describe("vícios de IA verificáveis (skill anti-ia)", () => {
  it("por ocorrência: uma basta para remontar", () => {
    const casos = [
      "Não é sobre editar. É sobre publicar.",
      "O problema não é o preço.",
      "Sem edição. Sem custo. Só cortes.",
      "O resultado? 60 cortes.",
      "Você sabia que o OpusClip corta vídeos?",
      "Imagine cortar um vídeo sozinho.",
      "Em resumo, ajuda a publicar.",
      "Chegou a hora de testar.",
      "O OpusClip conta com 60 créditos.",
      "Isso é um divisor de águas.",
      "Ajuda a publicar mais rápido!",
      "Dá mais resultados com menos esforço.",
    ];
    for (const c of casos) expect(viciosDeIA([c]).remonta.length, c).toBeGreaterThan(0);
  });
  it("frase limpa da casa passa", () => {
    expect(viciosDeIA(["O uso grátis do OpusClip dá 60 créditos por mês.", "Dá para testar cortes antes de pagar."]))
      .toEqual({ remonta: [], marca: [] });
  });
  it("por densidade, por campo: 1 deixa, 2 marca, 3 remonta", () => {
    expect(viciosDeIA(["Um recurso incrível."])).toEqual({ remonta: [], marca: [] });
    expect(viciosDeIA(["Um recurso incrível e poderoso."]).marca.length).toBe(1);
    expect(viciosDeIA(["Um recurso incrível, poderoso e definitivo."]).remonta.length).toBe(1);
    // em campos diferentes, não soma
    expect(viciosDeIA(["incrível", "poderoso", "definitivo"])).toEqual({ remonta: [], marca: [] });
  });
  it("especificidade (headlines-dr): gancho sem número quando a capa tem número", () => {
    expect(ganchoSemEspecificidade("OpusClip corta vídeos", "60 credits per month")).toBe(true);
    expect(ganchoSemEspecificidade("OpusClip: 60 créditos", "60 credits per month")).toBe(false);
    expect(ganchoSemEspecificidade("Nano Banana Pro não vem no grátis", "Recriação de imagens com o Nano Banana Pro")).toBe(false);
  });
  it("as regras vão nos dois prompts (Threads e carrossel)", () => {
    const t = promptThreadsDemo({ pauta: PAUTAS_ETAPA_1[0], textoDaPagina: "x", urlFonte: "https://x" });
    const c = promptCarrosselDemo({ pauta: PAUTAS_CARROSSEL_ETAPA_2[0], textoDaPagina: "x", urlFonte: "https://x" });
    expect(t).toContain(REGRAS_ANTI_IA_PROMPT);
    expect(c).toContain(REGRAS_ANTI_IA_PROMPT);
  });
});

describe("o modelo da escrita é parâmetro", () => {
  const antes = process.env.PRODUTOR_MODELO_ESCRITA;
  afterEach(() => {
    if (antes === undefined) delete process.env.PRODUTOR_MODELO_ESCRITA;
    else process.env.PRODUTOR_MODELO_ESCRITA = antes;
  });
  it("explícito > PRODUTOR_MODELO_ESCRITA > o padrão do dono (gemini-4-hydrogen)", () => {
    delete process.env.PRODUTOR_MODELO_ESCRITA;
    expect(modeloDaEscrita()).toBe("gemini-4-hydrogen");
    process.env.PRODUTOR_MODELO_ESCRITA = "gemini-2.5-pro";
    expect(modeloDaEscrita()).toBe("gemini-2.5-pro");
    expect(modeloDaEscrita("gemini-4-hydrogen")).toBe("gemini-4-hydrogen");
  });
});

describe("volta 4 (decisão do dono, 07/12): a reserva da escrita é o gemini-2.5-flash", () => {
  const antes = process.env.PRODUTOR_MODELO_RESERVA;
  afterEach(() => {
    if (antes === undefined) delete process.env.PRODUTOR_MODELO_RESERVA;
    else process.env.PRODUTOR_MODELO_RESERVA = antes;
  });
  it("explícito > PRODUTOR_MODELO_RESERVA > gemini-2.5-flash (nunca o flash-lite da reserva geral)", async () => {
    const { reservaDaEscrita, MODELO_RESERVA_PADRAO } = await import("../redacao.js");
    delete process.env.PRODUTOR_MODELO_RESERVA;
    expect(MODELO_RESERVA_PADRAO).toBe("gemini-2.5-flash");
    expect(reservaDaEscrita()).toBe("gemini-2.5-flash");
    process.env.PRODUTOR_MODELO_RESERVA = "outro";
    expect(reservaDaEscrita()).toBe("outro");
    expect(reservaDaEscrita("x")).toBe("x");
  });
});

describe("ensaio lado a lado sem reserva: a sobrecarga espera e tenta o mesmo modelo", () => {
  it("503, alta demanda e rede caída contam; cota (429) não", async () => {
    const { sobrecargaOuRede, ESPERAS_DA_SOBRECARGA_MS } = await import("../redacao.js");
    expect(sobrecargaOuRede("[503 Service Unavailable] This model is currently experiencing high demand")).toBe(true);
    expect(sobrecargaOuRede("fetch failed")).toBe(true);
    expect(sobrecargaOuRede("[429 Too Many Requests] You exceeded your current quota")).toBe(false);
    expect(ESPERAS_DA_SOBRECARGA_MS.length).toBe(2);
  });
});
