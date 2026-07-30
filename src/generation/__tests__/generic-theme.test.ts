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
      { status: "new", score: 900, sourcePlatform: "x", title: "com vídeo" },
      { status: "new", score: 100, sourcePlatform: "x-text", title: "fraco" },
      { status: "new", score: 500, sourcePlatform: "x-text", title: "o eleito" },
      { status: "used", score: 9999, sourcePlatform: "x-text", title: "já usado" },
    ]);
    expect(picked).toEqual({
      status: "new",
      score: 500,
      sourcePlatform: "x-text",
      title: "o eleito",
    });
  });

  it("sem x-text novo → null (geração normal)", () => {
    expect(
      pickAutoRadarPrintCandidate([
        { status: "new", score: 10, sourcePlatform: "reddit", title: "post do reddit" },
      ])
    ).toBeNull();
  });
});

describe("M-169 — retry dirigido quando o tema banido escapa pro gerador", () => {
  it("hasGenericThemeViolation distingue tema genérico de outras violações duras", async () => {
    const { hasGenericThemeViolation, evaluateAntiSlop } = await import(
      "../anti-slop-guard.js"
    );
    const generic = evaluateAntiSlop({
      // O caso REAL que atravessou em 21/07 (1ª geração manual pós-M-167).
      hook: "Cansado de pagar por cada ferramenta de produtividade? 💸",
      body: "Muitas vezes a solução tá de graça nas IAs que você já conhece.",
      hashtags: [],
    });
    expect(hasGenericThemeViolation(generic)).toBe(true);
    const clean = evaluateAntiSlop({
      hook: "O Gemini ganhou modo de pesquisa profunda hoje.",
      body: "Anexei um PDF de 80 páginas e pedi os riscos do contrato.",
      hashtags: [],
    });
    expect(hasGenericThemeViolation(clean)).toBe(false);
  });

  it("buildGenericThemeRetryNote nomeia o gancho banido e ordena troca de tema", async () => {
    const { buildGenericThemeRetryNote } = await import("../anti-slop-guard.js");
    const note = buildGenericThemeRetryNote(
      "Cansado de pagar por cada ferramenta de produtividade?",
      ["tema-generico-batido: \bcansad[oa]\s+de…", "outra-violacao: x"]
    );
    expect(note).toContain("<banned_attempt>");
    expect(note).toContain("Cansado de pagar por cada ferramenta");
    expect(note).toContain("TEMA COMPLETAMENTE DIFERENTE");
    // Só as violações de tema entram na nota (outras têm tratamento próprio).
    expect(note).not.toContain("outra-violacao");
  });
});
