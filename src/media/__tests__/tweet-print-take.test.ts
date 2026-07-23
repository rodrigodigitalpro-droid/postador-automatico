// src/media/__tests__/tweet-print-take.test.ts
//
// M-179 — TAKE PRÓPRIO do carrossel de print: a análise em PT-BR que transforma
// o repost (card + fotos originais) em conteúdo ORIGINAL (a Meta corta o alcance
// de repost sem transformação desde jul/2025). O take NUNCA é vazio: cascata
// legenda gerada → suggestedPhrase → ângulo humano, com fallback DETERMINÍSTICO
// quando a copy da IA falha. Tudo PURO.
import { describe, it, expect } from "vitest";
import {
  firstSentences,
  isUsableTake,
  resolvePrintTake,
} from "../tweet-print-take.js";
import { MAX_PRINT_PHOTOS } from "../x-post-print.js";

describe("M-179 — teto de slides da Meta (máx 10 no carrossel)", () => {
  it("card + fotos (cap) + take + follow ≤ 10", () => {
    // Composição MÁXIMA do carrossel de print com take (M-179):
    //   1 card + MAX_PRINT_PHOTOS fotos + 1 take + 1 follow.
    const card = 1;
    const take = 1;
    const follow = 1;
    const maxSlides = card + MAX_PRINT_PHOTOS + take + follow;
    expect(maxSlides).toBeLessThanOrEqual(10);
    // Prova de regressão: o cap de fotos não pode subir a ponto de estourar o
    // teto quando o take e o follow entram (M-179).
    expect(MAX_PRINT_PHOTOS).toBeLessThanOrEqual(7);
  });
});

describe("firstSentences", () => {
  it("pega as 1-3 primeiras frases (o CTA/hashtag do fim da legenda fica de fora)", () => {
    const caption =
      "O novo modelo gera vídeo em segundos. A qualidade impressiona. " +
      "Isso muda o fluxo de produção. Salva pra depois. #ia #video";
    const take = firstSentences(caption);
    expect(take).toBe(
      "O novo modelo gera vídeo em segundos. A qualidade impressiona. Isso muda o fluxo de produção."
    );
  });

  it("uma frase só → devolve ela inteira", () => {
    expect(firstSentences("A IA recriou a cena sozinha.")).toBe(
      "A IA recriou a cena sozinha."
    );
  });

  it("normaliza espaços/quebras de linha", () => {
    expect(firstSentences("  Linha um.\n\n  Linha dois.  ")).toBe(
      "Linha um. Linha dois."
    );
  });

  it("texto vazio → string vazia", () => {
    expect(firstSentences("")).toBe("");
    expect(firstSentences("   ")).toBe("");
  });

  it("frase única gigante é truncada com reticências dentro do teto", () => {
    const huge = "palavra ".repeat(80).trim() + ".";
    const take = firstSentences(huge);
    expect(take.length).toBeLessThanOrEqual(281);
    expect(take.endsWith("…")).toBe(true);
  });
});

describe("isUsableTake", () => {
  it("corpo suficiente → utilizável", () => {
    expect(isUsableTake("Isso muda tudo no fluxo.")).toBe(true);
  });
  it("lixo de parse curto → não utilizável", () => {
    expect(isUsableTake("ok")).toBe(false);
    expect(isUsableTake("")).toBe(false);
    expect(isUsableTake("   ")).toBe(false);
  });
});

describe("resolvePrintTake (M-179 — cascata e fallback determinístico)", () => {
  it("usa a legenda GERADA (análise pronta) quando disponível", () => {
    const take = resolvePrintTake({
      generatedCaption:
        "O lançamento acelera a edição de vídeo. Vale acompanhar de perto.",
      suggestedPhrase: "frase do radar que não deve ser usada aqui",
      phrase: null,
    });
    expect(take).toBe(
      "O lançamento acelera a edição de vídeo. Vale acompanhar de perto."
    );
  });

  it("FALLBACK DETERMINÍSTICO: copy falhou (null) → suggestedPhrase do candidato", () => {
    const take = resolvePrintTake({
      generatedCaption: null,
      suggestedPhrase: "A ferramenta agora faz isso sozinha em segundos.",
      phrase: null,
    });
    expect(take).toBe("A ferramenta agora faz isso sozinha em segundos.");
  });

  it("copy inutilizável (curta demais) → cai na suggestedPhrase", () => {
    const take = resolvePrintTake({
      generatedCaption: "ok",
      suggestedPhrase: "O contexto por trás da notícia importa muito.",
      phrase: null,
    });
    expect(take).toBe("O contexto por trás da notícia importa muito.");
  });

  it("sem copy e sem suggestedPhrase → usa o ângulo humano (phrase)", () => {
    const take = resolvePrintTake({
      generatedCaption: null,
      suggestedPhrase: null,
      phrase: "Meu ponto de vista sobre esse lançamento.",
    });
    expect(take).toBe("Meu ponto de vista sobre esse lançamento.");
  });

  it("NADA utilizável → null (o caller pula o slide, nunca renderiza vazio)", () => {
    expect(
      resolvePrintTake({
        generatedCaption: null,
        suggestedPhrase: null,
        phrase: null,
      })
    ).toBeNull();
    // Frases curtas demais em todas as camadas também → null.
    expect(
      resolvePrintTake({
        generatedCaption: "a",
        suggestedPhrase: "b",
        phrase: "c",
      })
    ).toBeNull();
  });
});
