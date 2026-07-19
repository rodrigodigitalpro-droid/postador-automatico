// src/publish/__tests__/strip-system-appends.test.ts
//
// M-160 — o strip dos appends do motor ANTES do re-check de CTA. As duas
// primeiras fixtures são CAPTIONS REAIS do banco de produção (18/07/2026):
// o falso positivo que motivou o fix e um bloqueio legítimo que NÃO pode
// regredir. Determinístico e SEM rede.
import { describe, it, expect } from "vitest";
import { stripSystemAppends } from "../strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";

// Caption REAL do post 87f2b6bf (tweet-print do @claudeai) — bloqueado por
// "url-inventada" na publicação em 18/07 19:30. A única URL é o crédito
// determinístico do motor. DEPOIS do strip: limpa.
const REAL_TWEET_PRINT_CAPTION = `Claude Fable 5 agora vem em todos os planos Max e Team Premium a partir de 20 de julho. Usuários Pro e Team Standard continuarão com acesso via créditos de uso.

💬 via @claudeai — X

Fonte original: https://x.com/claudeai/status/2078302415804379218?s=20`;

// Caption REAL do post 22ac8ca8 (carrossel) — bloqueio LEGÍTIMO por
// oferta-inexistente ("tô criando um guia... em breve você vai ter acesso").
// O strip NÃO pode salvar este.
const REAL_FABRICATED_OFFER_CAPTION = `Todo mundo fala que AI Agents são a bala de prata pra produtividade.

Eu ensino exatamente essa mentalidade e as técnicas de prompts que fazem a IA trabalhar pra VOCÊ, sem complicação. Se você quer ir além do básico e realmente dominar a IA no dia a dia, eu tô criando um guia completo + pacote de prompts práticos que vai mudar seu jogo. Fica de olho nos próximos posts, em breve você vai ter acesso.

Qual a tarefa mais chata que você queria que um agente IA resolvesse pra você? Comenta aqui!`;

describe("stripSystemAppends (M-160)", () => {
  it("REGRESSÃO DO INCIDENTE: a caption real do tweet-print fica LIMPA após o strip", () => {
    const stripped = stripSystemAppends(REAL_TWEET_PRINT_CAPTION);
    expect(stripped).not.toContain("Fonte original");
    expect(stripped).not.toContain("via @claudeai");
    expect(stripped).toContain("Claude Fable 5");
    expect(detectCtaViolationsInText(stripped)).toEqual([]);
  });

  it("bloqueio LEGÍTIMO continua preso: isca fabricada da IA não é salva pelo strip", () => {
    const stripped = stripSystemAppends(REAL_FABRICATED_OFFER_CAPTION);
    expect(detectCtaViolationsInText(stripped)).toContain("oferta-inexistente");
  });

  it("remove o crédito de vídeo (🎥) e a linha do funil DM (M-114)", () => {
    const caption = [
      "A IA recriou a cena inteira sozinha. De qual lado você fica?",
      "🎥 via u/creator — Reddit",
      "Fonte original: https://reddit.com/r/aivideo/comments/abc123/post",
      '💬 Comenta "LINK" que eu te mando o link no direct.',
    ].join("\n\n");
    const stripped = stripSystemAppends(caption);
    expect(stripped).toBe(
      "A IA recriou a cena inteira sozinha. De qual lado você fica?"
    );
    expect(detectCtaViolationsInText(stripped)).toEqual([]);
  });

  it("NÃO remove 'Fonte original' com domínio FORA da allowlist (IA fabricando o formato)", () => {
    const caption =
      "Olha isso.\n\nFonte original: https://golpe.xyz/material-gratis";
    const stripped = stripSystemAppends(caption);
    expect(stripped).toContain("golpe.xyz");
    expect(detectCtaViolationsInText(stripped)).toContain("url-inventada");
  });

  it("URL inventada pela IA FORA dos blocos do motor continua flagada", () => {
    const caption = [
      "Acesse iadescomplicada.com.br/materiais pra saber mais.",
      "💬 via @autor — X",
      "Fonte original: https://x.com/autor/status/123",
    ].join("\n\n");
    expect(detectCtaViolationsInText(stripSystemAppends(caption))).toContain(
      "url-inventada"
    );
  });

  it("legenda sem appends volta intacta (trim apenas)", () => {
    expect(stripSystemAppends("Legenda comum sem nada do motor.")).toBe(
      "Legenda comum sem nada do motor."
    );
  });
});
