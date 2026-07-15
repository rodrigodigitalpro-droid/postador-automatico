import { describe, it, expect } from "vitest";
import { buildThreadsTextUserPrompt } from "../gemini-client.js";

describe("buildThreadsTextUserPrompt (post de texto puro do Threads)", () => {
  it("pede post curto, text-first, com hook e SEM mídia/bloco de hashtag", () => {
    const p = buildThreadsTextUserPrompt().toLowerCase();
    expect(p).toContain("threads");
    expect(p).toContain("text-first");
    expect(p).toMatch(/short|scroll-stopping/);
    expect(p).toContain("hook test");
    expect(p).toMatch(/no image|no hashtag/);
    expect(p).toMatch(/280|500/); // limite de tamanho
  });

  it("reforça as regras de CTA honesta (sem link na bio / DM / URL inventada)", () => {
    const p = buildThreadsTextUserPrompt().toLowerCase();
    expect(p).toContain("link na bio");
    expect(p).toContain("dm");
    expect(p).toContain("url");
  });

  // ── M-72 — atual (data) + polêmico/viral + grounded ──

  it("é ciente da DATA e proíbe ano antigo de memória (mata o '2024')", () => {
    const p = buildThreadsTextUserPrompt({ dateISO: "2026-06-25" });
    expect(p).toContain("TODAY IS 2026-06-25");
    expect(p).toContain("current year is 2026");
    expect(p.toLowerCase()).toContain("2024"); // proíbe explicitamente escrever "em 2024"
    expect(p).toMatch(/never default to a year earlier/i);
  });

  it("usa o <market_pulse> grounded como ÚNICA fonte de fatos atuais", () => {
    const p = buildThreadsTextUserPrompt().toLowerCase();
    expect(p).toContain("market_pulse");
    expect(p).toMatch(/only source of current facts/);
    expect(p).toMatch(/if .*market_pulse.* is absent/);
  });

  it("nível 'ousado' (default) pede take que divide opinião", () => {
    const p = buildThreadsTextUserPrompt();
    expect(p).toMatch(/SPLITS THE ROOM/);
    expect(p).toMatch(/CONTROVERSY, NOT DEFAMATION/);
    expect(p).toMatch(/never.*fake news/i);
  });

  it("o nível de polêmica muda a linha de objetivo", () => {
    expect(buildThreadsTextUserPrompt({ controversyLevel: "moderado" })).toMatch(
      /measured stance/
    );
    expect(buildThreadsTextUserPrompt({ controversyLevel: "agressivo" })).toMatch(
      /PROVOCATIVE, HIGHLY DIVISIVE/
    );
    // valor inválido cai no default ousado
    expect(buildThreadsTextUserPrompt({ controversyLevel: "xpto" })).toMatch(
      /SPLITS THE ROOM/
    );
  });

  it("o molde de hook varia pela seed (não soa como bot de 1 template)", () => {
    const a = buildThreadsTextUserPrompt({ variationSeed: 0 });
    const b = buildThreadsTextUserPrompt({ variationSeed: 1 });
    expect(a).toContain("CONTRARIAN");
    expect(b).toContain("TWO-SIDED DEBATE");
    expect(a).not.toEqual(b);
  });

  it("proíbe filosofia vaga (fortune-cookie)", () => {
    expect(buildThreadsTextUserPrompt()).toMatch(/NO VAGUE PHILOSOPHY/);
  });

  // ── M-135 — auto-conserto: reescrita dirigida pela crítica do porteiro ──

  it("com critique, injeta o texto reprovado + as notas do editor (reescrita dirigida)", () => {
    const p = buildThreadsTextUserPrompt({
      critique: {
        notes: "Gancho fraco; nomeie a ferramenta e tome partido.",
        previousCaption: "IA está mudando tudo. O que você acha?",
      },
    });
    expect(p).toContain("REWRITE TASK");
    expect(p).toContain("IA está mudando tudo. O que você acha?");
    expect(p).toContain("Gancho fraco; nomeie a ferramenta e tome partido.");
    // As regras da casa continuam valendo por inteiro na reescrita.
    expect(p).toMatch(/rules below.*still applies in full/i);
    expect(p).toContain("HOOK TEST");
  });

  it("sem critique, o prompt não tem bloco de reescrita (caminho de sempre intacto)", () => {
    expect(buildThreadsTextUserPrompt()).not.toContain("REWRITE TASK");
  });
});
