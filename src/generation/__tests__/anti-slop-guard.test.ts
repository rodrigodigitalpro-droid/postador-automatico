import { describe, it, expect } from "vitest";
import {
  detectHardSlopInText,
  evaluateAntiSlop,
  hasHardSlop,
  stripGenericHashtags,
} from "../anti-slop-guard.js";

describe("detectHardSlopInText (M-70 — texto livre: CTA + clichê)", () => {
  it("pega CTA desonesta 'link na bio'", () => {
    expect(detectHardSlopInText("O link tá na bio, corre!")).toContain("cta:link-na-bio");
  });

  it("pega entrega por DM/comentário", () => {
    expect(detectHardSlopInText("comenta AQUI que eu te mando o material no direct")).toContain(
      "cta:entrega-dm-comentario"
    );
  });

  it("pega clichê de IA ('muda o jogo')", () => {
    expect(detectHardSlopInText("essa ferramenta muda o jogo de vez")).toContain(
      "slop:cliche-de-ia"
    );
  });

  it("texto limpo e específico não acusa nada", () => {
    expect(detectHardSlopInText("Testei o NotebookLM por 7 dias e cortei 3h de leitura.")).toEqual(
      []
    );
  });
});

describe("evaluateAntiSlop (M-70 — post completo)", () => {
  it("abertura-clichê no gancho é violação DURA", () => {
    const r = evaluateAntiSlop({
      hook: "Hoje eu vou te mostrar como crescer no Instagram",
      body: "passo 1, passo 2",
    });
    expect(r.hardViolations).toContain("hook:cliche-de-abertura");
    expect(hasHardSlop(r)).toBe(true);
  });

  it("CTA desonesta no corpo é violação DURA", () => {
    const r = evaluateAntiSlop({
      hook: "3 erros que matam seu alcance no Reels",
      body: "Detalho cada um. O link completo tá na bio.",
    });
    expect(r.ctaViolations).toContain("link-na-bio");
    expect(hasHardSlop(r)).toBe(true);
  });

  it("conteúdo forte e específico passa limpo (sem hard, sem soft de especificidade)", () => {
    const r = evaluateAntiSlop({
      hook: "O ChatGPT tem 1 recurso que 90% ignora",
      body: "Ative o modo de voz e ganhe 2h por semana. Testei no Canva também.",
      hashtags: ["#inteligenciaartificial", "#chatgpt", "#produtividade"],
    });
    expect(hasHardSlop(r)).toBe(false);
    expect(r.softViolations).not.toContain("sem-especificidade");
  });

  it("hook sem número nem coisa nomeada vira SOFT 'sem-especificidade' (não bloqueia)", () => {
    const r = evaluateAntiSlop({
      hook: "pare de perder tempo agora",
      body: "foque no que importa e siga em frente",
    });
    expect(r.softViolations).toContain("sem-especificidade");
    expect(hasHardSlop(r)).toBe(false); // soft NÃO bloqueia sozinho
  });

  it("limpa hashtags genéricas e sinaliza quando a maioria era genérica", () => {
    const r = evaluateAntiSlop({
      hook: "5 prompts de IA que economizam 1h",
      body: "lista salvável",
      hashtags: ["#fyp", "#viral", "#instagood", "#promptengineering"],
    });
    expect(r.cleanedHashtags).toEqual(["#promptengineering"]);
    expect(r.removedHashtags).toEqual(["#fyp", "#viral", "#instagood"]);
    expect(r.softViolations).toContain("hashtags-genericas");
  });
});

describe("stripGenericHashtags (M-70)", () => {
  it("remove genéricas (inclusive com acento/caixa) e mantém de nicho", () => {
    const { cleaned, removed } = stripGenericHashtags([
      "#Motivação",
      "#FYP",
      "#marketingdigital",
      "#viralReels",
    ]);
    expect(cleaned).toEqual(["#marketingdigital"]);
    expect(removed).toEqual(["#Motivação", "#FYP", "#viralReels"]);
  });

  it("lista vazia → vazio", () => {
    expect(stripGenericHashtags([])).toEqual({ cleaned: [], removed: [] });
  });
});
