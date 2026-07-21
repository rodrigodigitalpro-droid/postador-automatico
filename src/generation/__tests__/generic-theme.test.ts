// src/generation/__tests__/generic-theme.test.ts
//
// M-167 — a denylist de TEMAS GENÉRICOS BATIDOS (a família que os dados de
// 14 dias mataram: 0 shares, alcance 8-46) + o picker do print automático.
// Determinístico e SEM rede.
import { describe, it, expect, vi } from "vitest";
import { detectGenericTheme, evaluateAntiSlop } from "../anti-slop-guard.js";

vi.mock("../../db/client.js", () => ({ db: {} }));
import { pickAutoRadarPrintCandidate } from "../../intelligence/radar-autopilot.js";

describe("detectGenericTheme (M-167)", () => {
  it("pega os DOIS temas reais dos carrosséis mortos de 21/07", () => {
    expect(
      detectGenericTheme(
        "PARE DE PERDER TEMPO: 3 IAS GRATUITAS QUE RESOLVEM SEU DIA"
      ).length
    ).toBeGreaterThan(0);
    expect(
      detectGenericTheme(
        "Cansado de pagar por ferramentas de IA que entregam resultados?"
      ).length
    ).toBeGreaterThan(0);
  });

  it("pega o listicle e a dica-de-2023", () => {
    expect(
      detectGenericTheme("5 ferramentas gratuitas de IA pra sua rotina").length
    ).toBeGreaterThan(0);
    expect(
      detectGenericTheme("Use o ChatGPT para escrever e-mails profissionais")
        .length
    ).toBeGreaterThan(0);
    expect(
      detectGenericTheme("Você está usando IA do jeito errado").length
    ).toBeGreaterThan(0);
  });

  it("NÃO flaga conteúdo específico e legítimo sobre as mesmas ferramentas", () => {
    expect(
      detectGenericTheme(
        "O Gemini 2.5 ganhou modo de pesquisa profunda: anexei um PDF de 80 páginas e pedi os 5 riscos do contrato — saiu em 40 segundos."
      )
    ).toEqual([]);
    expect(
      detectGenericTheme(
        "A OpenAI liberou o novo modo de voz pra todo mundo hoje."
      )
    ).toEqual([]);
  });

  it("entra como violação DURA no evaluateAntiSlop", () => {
    const report = evaluateAntiSlop({
      hook: "Pare de perder tempo: 3 IAs gratuitas que resolvem seu dia",
      body: "Gemini resume PDFs. Copilot cria imagens. ChatGPT escreve.",
      hashtags: [],
    });
    expect(
      report.hardViolations.some((v) => v.startsWith("tema-generico-batido"))
    ).toBe(true);
  });
});

describe("pickAutoRadarPrintCandidate (M-167)", () => {
  it("escolhe o x-text 'new' de maior score; ignora outras fontes e status", () => {
    const picked = pickAutoRadarPrintCandidate([
      { status: "new", score: 900, sourcePlatform: "x" },
      { status: "new", score: 100, sourcePlatform: "x-text" },
      { status: "new", score: 500, sourcePlatform: "x-text" },
      { status: "used", score: 9999, sourcePlatform: "x-text" },
    ]);
    expect(picked).toEqual({
      status: "new",
      score: 500,
      sourcePlatform: "x-text",
    });
  });

  it("sem x-text novo → null (geração normal)", () => {
    expect(
      pickAutoRadarPrintCandidate([
        { status: "new", score: 10, sourcePlatform: "reddit" },
      ])
    ).toBeNull();
  });
});
