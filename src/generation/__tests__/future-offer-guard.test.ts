import { describe, it, expect } from "vitest";
import { detectCtaViolationsInText } from "../quality-gate.js";

/**
 * Fecha a brecha real (2026-06-29): a IA prometeu um material no FUTURO ("tô
 * criando um guia... em breve você vai ter acesso") — o publish bloqueou, mas a
 * forma de tease futuro podia escapar do detector. Agora pega presente E futuro,
 * SEM falso-positivo em frases legítimas.
 */
describe("oferta-inexistente — tease FUTURO de material", () => {
  it("pega 'tô criando um guia ... em breve você vai ter acesso' (caso real)", () => {
    const cap =
      "eu tô criando um guia completo + pacote de prompts práticos que vai mudar seu jogo. Fica de olho nos próximos posts, em breve você vai ter acesso.";
    expect(detectCtaViolationsInText(cap)).toContain("oferta-inexistente");
  });

  it("pega 'em breve você vai ter acesso ao material'", () => {
    expect(
      detectCtaViolationsInText("em breve você vai ter acesso ao material")
    ).toContain("oferta-inexistente");
  });

  it("pega 'fica de olho que logo libero o pacote de prompts'", () => {
    expect(
      detectCtaViolationsInText("fica de olho que logo libero o pacote de prompts")
    ).toContain("oferta-inexistente");
  });

  it("pega 'tô montando uma planilha' (gerúndio que escapava)", () => {
    expect(
      detectCtaViolationsInText("tô montando uma planilha pra você")
    ).toContain("oferta-inexistente");
  });

  // ── falso-positivos: frases legítimas NÃO podem ser bloqueadas ──
  it("NÃO bloqueia 'em breve a IA vai ter mais recursos' (sem deliverable/acesso)", () => {
    expect(
      detectCtaViolationsInText("em breve a IA vai ter mais recursos incríveis")
    ).not.toContain("oferta-inexistente");
  });

  it("NÃO bloqueia 'em breve trago mais dicas, me segue'", () => {
    expect(
      detectCtaViolationsInText("em breve trago mais dicas no perfil, me segue")
    ).not.toContain("oferta-inexistente");
  });

  it("NÃO bloqueia menção a app real ('acesse o ChatGPT, é grátis')", () => {
    expect(
      detectCtaViolationsInText("acesse o ChatGPT, é grátis e muda seu dia")
    ).not.toContain("oferta-inexistente");
  });

  it("NÃO bloqueia CTA de engajamento puro", () => {
    expect(
      detectCtaViolationsInText("Salva esse post e comenta qual te pegou mais")
    ).toEqual([]);
  });
});
