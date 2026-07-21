// src/generation/__tests__/caption-rewrite.test.ts
//
// M-166 — guardas determinísticas da autocorreção de legenda (a reescrita
// NUNCA pode piorar) + seleção da crítica textual do veredito visual.
// Determinístico e SEM rede.
import { describe, it, expect } from "vitest";
import { acceptRewrittenCaption } from "../caption-rewrite.js";
import {
  selectCaptionCritique,
  mergeUnfixedBlockingImageIssues,
} from "../visual-qa.js";
import type { VisualQaVerdict } from "../visual-qa.js";

const ORIGINAL =
  "Chega de pagar caro por ferramentas de IA! Essas três opções gratuitas resolvem o dia a dia de quem produz conteúdo. Salva esse post pra testar depois.";

describe("acceptRewrittenCaption (M-166)", () => {
  it("reescrita saudável (longa, sem CTA proibida, sem slop) → aceita", () => {
    const ok =
      "Chega de pagar caro por ferramentas de IA! Essas três opções gratuitas resolvem o dia a dia de quem produz conteúdo. Me conta nos comentários qual você vai testar.";
    expect(acceptRewrittenCaption(ORIGINAL, ok)).toBe(true);
  });

  it("vazia/curta/mutilada → rejeita (mantém a original)", () => {
    expect(acceptRewrittenCaption(ORIGINAL, "")).toBe(false);
    expect(acceptRewrittenCaption(ORIGINAL, "Legenda curta.")).toBe(false);
    expect(acceptRewrittenCaption(ORIGINAL, null)).toBe(false);
    expect(acceptRewrittenCaption(ORIGINAL, undefined)).toBe(false);
  });

  it("reescrita que INTRODUZ CTA desonesta → rejeita", () => {
    const bad =
      "Essas três ferramentas gratuitas resolvem o dia a dia de quem produz conteúdo com IA. Comenta EU QUERO que eu te mando o guia completo no direct.";
    expect(acceptRewrittenCaption(ORIGINAL, bad)).toBe(false);
  });

  it("reescrita que INTRODUZ url inventada → rejeita", () => {
    const bad =
      "Essas três ferramentas gratuitas resolvem o dia a dia de quem produz conteúdo. Baixe a lista completa em iadescomplicada.com.br/ferramentas agora.";
    expect(acceptRewrittenCaption(ORIGINAL, bad)).toBe(false);
  });

  it("idêntica à original → rejeita (sem mudança real)", () => {
    expect(acceptRewrittenCaption(ORIGINAL, ORIGINAL)).toBe(false);
    expect(acceptRewrittenCaption(ORIGINAL, `  ${ORIGINAL}  `)).toBe(false);
  });
});

describe("selectCaptionCritique (M-166)", () => {
  const verdict = (issues: VisualQaVerdict["issues"]): VisualQaVerdict => ({
    pass: false,
    scrollStopper: 6,
    issues,
  });

  it("junta detail+fix das issues TEXTUAIS (tease-sem-entrega, cta-dupla)", () => {
    const critique = selectCaptionCritique(
      verdict([
        {
          slideIndex: null,
          type: "cta-dupla",
          detail: "Duas chamadas para ação concorrentes.",
          fix: "Remover a CTA da legenda e manter só o botão COMENTA.",
        },
        {
          slideIndex: 0,
          type: "imagem-incoerente",
          detail: "Imagem de spa não conversa com o gancho.",
          fix: "laptop screen ai tools",
        },
      ])
    );
    expect(critique).toContain("Duas chamadas para ação");
    expect(critique).toContain("Conserto: Remover a CTA");
    // Issue de IMAGEM fica de fora (o retry dirigido cuida dela).
    expect(critique).not.toContain("laptop screen");
  });

  it("sem issues textuais → null (nada a reescrever)", () => {
    expect(
      selectCaptionCritique(
        verdict([
          {
            slideIndex: 1,
            type: "marca-terceiro",
            detail: "Logo da Apple visível.",
            fix: "generic laptop screen",
          },
        ])
      )
    ).toBeNull();
  });
});

describe("mergeUnfixedBlockingImageIssues (M-166, linha da honestidade)", () => {
  const brandIssue = {
    slideIndex: 3,
    type: "marca-terceiro" as const,
    detail: "Logo da Samsung visível.",
    fix: "generic tablet on desk",
  };
  const original: VisualQaVerdict = {
    pass: false,
    scrollStopper: 7,
    issues: [brandIssue],
  };

  it("re-julgamento APROVOU mas o slide bloqueante NÃO foi re-renderizado → issue volta e pass cai", () => {
    const reJudged: VisualQaVerdict = { pass: true, scrollStopper: 8, issues: [] };
    const merged = mergeUnfixedBlockingImageIssues(
      original,
      reJudged,
      new Set() // nenhum slide re-renderizado
    );
    expect(merged.pass).toBe(false);
    expect(merged.issues).toContainEqual(brandIssue);
  });

  it("slide foi EFETIVAMENTE re-renderizado → o veredito novo vale como está", () => {
    const reJudged: VisualQaVerdict = { pass: true, scrollStopper: 8, issues: [] };
    const merged = mergeUnfixedBlockingImageIssues(
      original,
      reJudged,
      new Set([3])
    );
    expect(merged.pass).toBe(true);
    expect(merged.issues).toHaveLength(0);
  });

  it("re-julgamento já re-flagou a mesma issue → não duplica", () => {
    const reJudged: VisualQaVerdict = {
      pass: false,
      scrollStopper: 6,
      issues: [brandIssue],
    };
    const merged = mergeUnfixedBlockingImageIssues(original, reJudged, new Set());
    expect(merged.issues).toHaveLength(1);
  });
});
