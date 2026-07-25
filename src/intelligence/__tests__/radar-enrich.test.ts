// src/intelligence/__tests__/radar-enrich.test.ts
//
// M-129 — decisão do enriquecimento do candidato colado à mão: SÓ status 'new'
// com frase vazia enriquece, e o juiz reprovar NUNCA vira descarte (o fundador
// colou de propósito) — por construção o outcome só tem 'fill'/'skip', jamais
// um 'dismiss'. Determinístico e SEM rede.
import { describe, it, expect, vi } from "vitest";

// radar-enrich importa isUsablePhrase de radar-autopilot, que puxa o client
// Drizzle (LANÇA no import sem DATABASE_URL) — mock inerte, padrão do vizinho
// radar-autopilot.test.
vi.mock("../../db/client.js", () => ({ db: {} }));

import {
  shouldEnrichCandidate,
  enrichOutcomeFromVerdict,
} from "../radar-enrich.js";

describe("shouldEnrichCandidate", () => {
  it("status 'new' + frase null/vazia/whitespace → enriquece", () => {
    expect(
      shouldEnrichCandidate({ status: "new", suggestedPhrase: null })
    ).toBe(true);
    expect(shouldEnrichCandidate({ status: "new", suggestedPhrase: "" })).toBe(
      true
    );
    expect(
      shouldEnrichCandidate({ status: "new", suggestedPhrase: "   " })
    ).toBe(true);
  });

  it("frase já preenchida (varredura/humano) → NÃO sobrescreve", () => {
    expect(
      shouldEnrichCandidate({
        status: "new",
        suggestedPhrase: "A IA recriou a cena inteira sozinha.",
      })
    ).toBe(false);
  });

  it("status != 'new' (building/used/dismissed/failed) → nunca enriquece", () => {
    for (const status of ["building", "used", "dismissed", "failed"]) {
      expect(shouldEnrichCandidate({ status, suggestedPhrase: null })).toBe(
        false
      );
    }
  });
});

describe("enrichOutcomeFromVerdict", () => {
  it("relevante + frase utilizável → fill com a frase trimada", () => {
    expect(
      enrichOutcomeFromVerdict({
        relevant: true,
        phrase: "  Olha o que o Sora 2 fez com um prompt só.  ",
      })
    ).toEqual({
      action: "fill",
      phrase: "Olha o que o Sora 2 fez com um prompt só.",
    });
  });

  it("juiz reprovou → skip 'juiz-reprovou' (NUNCA existe descarte — o fundador colou de propósito)", () => {
    const outcome = enrichOutcomeFromVerdict({ relevant: false, phrase: null });
    expect(outcome).toEqual({
      action: "skip",
      reason: "juiz-reprovou",
      note: null,
      // M-181 — sem frase do juiz, o card segue vazio (nada a sugerir).
      phrase: null,
    });
  });

  // M-181 — MUDANÇA DE CONTRATO DELIBERADA (mandato do fundador 24/07: "quero
  // que ela faça a frase mesmo com o alerta"). ANTES: reprovado COM frase
  // descartava a frase e o card chegava MUDO — o dono tinha de escrever à mão.
  // AGORA o skip CARREGA a frase: o card mostra alerta + sugestão e ele monta
  // em 1 clique se discordar. Continua 'skip' de propósito — o candidato segue
  // 'new' e nenhuma lane automática o consome (a trava é a judgeNote no picker).
  it("M-181 — reprovado COM frase utilizável → skip CARREGA a frase (card pronto pro humano)", () => {
    expect(
      enrichOutcomeFromVerdict({
        relevant: false,
        phrase:
          "Uma frase perfeitamente utilizável de quinze palavras que o juiz reprovou mesmo assim hoje.",
        note: "fora do nicho",
      })
    ).toEqual({
      action: "skip",
      reason: "juiz-reprovou",
      note: "fora do nicho",
      phrase:
        "Uma frase perfeitamente utilizável de quinze palavras que o juiz reprovou mesmo assim hoje.",
    });
  });

  it("M-181 — reprovado com frase CURTA (abaixo do piso) → phrase null, nada de lixo no card", () => {
    expect(
      enrichOutcomeFromVerdict({
        relevant: false,
        phrase: "curta demais",
        note: "fora do nicho",
      })
    ).toEqual({
      action: "skip",
      reason: "juiz-reprovou",
      note: "fora do nicho",
      phrase: null,
    });
  });

  // M-159 — o juiz vira CONSELHEIRO: a reprova carrega a opinião (note) pro
  // card mostrar; whitespace puro vira null (nada de nota vazia no painel).
  it("juiz reprovou COM nota → skip carrega a nota trimada (o card mostra e o humano decide)", () => {
    expect(
      enrichOutcomeFromVerdict({
        relevant: false,
        phrase: null,
        note: "  Conteúdo regional sem vínculo com IA — fraco pro nicho.  ",
      })
    ).toEqual({
      action: "skip",
      reason: "juiz-reprovou",
      note: "Conteúdo regional sem vínculo com IA — fraco pro nicho.",
      phrase: null,
    });
    expect(
      enrichOutcomeFromVerdict({ relevant: false, phrase: null, note: "   " })
    ).toEqual({
      action: "skip",
      reason: "juiz-reprovou",
      note: null,
      phrase: null,
    });
  });

  it("relevante mas frase curta demais (piso de 5 palavras) → skip 'frase-inutilizavel'", () => {
    expect(
      enrichOutcomeFromVerdict({ relevant: true, phrase: "curta demais" })
    ).toEqual({ action: "skip", reason: "frase-inutilizavel", note: null });
    expect(
      enrichOutcomeFromVerdict({ relevant: true, phrase: null })
    ).toEqual({ action: "skip", reason: "frase-inutilizavel", note: null });
  });

  it("veredito ausente (lote vazio/desalinhado) → skip 'sem-veredito'", () => {
    expect(enrichOutcomeFromVerdict(undefined)).toEqual({
      action: "skip",
      reason: "sem-veredito",
      note: null,
    });
  });
});
