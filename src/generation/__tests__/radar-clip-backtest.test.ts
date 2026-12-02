// src/generation/__tests__/radar-clip-backtest.test.ts
//
// Fase 14 (2c, revisão) — o CRITÉRIO do backtest da conferência visual
// (criterioDoBacktest, usado por scripts/backtest-clip-check.mjs).
//
// Fixture: as duas rodadas de 01/12/2026, com as respostas que o backtest
// guardou — R1 no gemini-2.5-flash com o pedido v1, R2 no gemini-2.5-flash-lite
// com o pedido v2 (o que está no código). O resumo antigo do script contava só
// os vídeos com veredito: na R2, com 2 dos 3 reels acima de 1.000 sem cota,
// dizia "alcance acima de 1.000: 1 de 1 aprovados". Na R1, a resposta do
// a9943aa0 veio da reserva (flash-lite) e contava como do flash.
import { describe, it, expect } from "vitest";
import {
  ALCANCE_DE_REFERENCIA,
  FAIXA_DE_DISPENSA,
  criterioDoBacktest,
  type VideoDoBacktest,
} from "../radar-clip-backtest.js";

const FLASH = "gemini-2.5-flash";
const LITE = "gemini-2.5-flash-lite";

/** [começo do id, alcance, classe (null = sem veredito), a regra aprovou?, quem respondeu] */
type Linha = [string, number, string | null, boolean, string?];

const video = ([curto, alcance, classe, aprova, modelo]: Linha): VideoDoBacktest =>
  classe === null
    ? { curto, alcance, review: null, aprova: false, semVeredito: "juiz-indisponivel (sem-cota)" }
    : { curto, alcance, review: { classe, modelo }, aprova };

/** Rodada 2 de 01/12/2026 — o modelo e o pedido do código. */
const R2: VideoDoBacktest[] = (
  [
    ["57673c98", 1269, null, false],
    ["a9943aa0", 1208, null, false],
    ["1159a6c5", 1081, "demo-visual", true, LITE],
    ["0762b4cd", 147, null, false],
    ["7c2d3fcc", 140, null, false],
    ["bba10024", 138, "demo-visual", true, LITE],
    ["c613756c", 127, "para-desenvolvedor", false, LITE],
    ["0a34147c", 125, "para-desenvolvedor", false, LITE],
    ["30f88b2a", 116, "demo-visual", true, LITE],
    ["b8a2d736", 114, "para-desenvolvedor", false, LITE],
    ["e4eae6fc", 103, "ima-de-audiencia", true, LITE],
    ["e316969e", 94, "demo-visual", true, LITE],
    ["48ef9d95", 57, "anuncio-corporativo", false, LITE],
    ["9f87b6f4", 47, "anuncio-corporativo", false, LITE],
    ["d6dab608", 30, "pessoa-falando", false, LITE],
    ["189cc76f", 28, "anuncio-corporativo", false, LITE],
    ["2d60c6bc", 18, "demo-visual", true, LITE],
    ["6848434f", 10, "anuncio-corporativo", false, LITE],
  ] as Linha[]
).map(video);

/** Rodada 1 de 01/12/2026 — as três referências e a faixa de 10 a 60. */
const R1: VideoDoBacktest[] = (
  [
    ["57673c98", 1269, "ima-de-audiencia", true, FLASH],
    // a cota do flash acabou: quem respondeu foi a reserva
    ["a9943aa0", 1208, "demo-visual", true, LITE],
    ["1159a6c5", 1081, "para-desenvolvedor", false, FLASH],
    ["48ef9d95", 57, "anuncio-corporativo", false, FLASH],
    ["9f87b6f4", 47, "demo-visual", true, FLASH],
    ["d6dab608", 30, "pessoa-falando", false, FLASH],
    ["189cc76f", 28, "anuncio-corporativo", false, FLASH],
    ["2d60c6bc", 18, "para-desenvolvedor", false, FLASH],
    ["6848434f", 10, "anuncio-corporativo", false, FLASH],
  ] as Linha[]
).map(video);

/** Uma rodada que fecha: os 5 acima de 1.000 aprovados e a faixa de 10 a 60 conferida. */
const FECHA: VideoDoBacktest[] = (
  [
    ["ac369dd5", 1756, "demo-visual", true, LITE],
    ["57673c98", 1269, "ima-de-audiencia", true, LITE],
    ["a9943aa0", 1208, "demo-visual", true, LITE],
    ["1159a6c5", 1081, "demo-visual", true, LITE],
    ["f67bd855", 1061, "noticia-visual", true, LITE],
    ["bba10024", 138, "demo-visual", true, LITE],
    ["f04ada99", 44, "anuncio-corporativo", false, LITE],
    ["59be4dcd", 18, "para-desenvolvedor", false, LITE],
    ["47cadc73", 15, "demo-visual", true, LITE],
  ] as Linha[]
).map(video);

const ultima = (linhas: string[]) => linhas[linhas.length - 1];

describe("fase 14 (2c, revisão) — critério do backtest da conferência visual", () => {
  it("R2 de 01/12 (o modelo e o pedido do código) NÃO fecha: 2 dos 3 acima de 1.000 ficaram sem veredito", () => {
    const c = criterioDoBacktest(R2, LITE);

    expect(c.fechou).toBe(false);
    // o resumo antigo dizia "1 de 1 aprovados"
    expect(c.linhas[0]).toContain(`1 de 3 aprovados pelo ${LITE}`);
    expect(c.linhas[0]).toContain(
      `sem veredito do ${LITE}: 57673c98 (1.269, juiz-indisponivel (sem-cota)), a9943aa0 (1.208, juiz-indisponivel (sem-cota))`
    );
    expect(ultima(c.linhas)).toBe(`critério: NÃO FECHOU — 2 de referência sem veredito do ${LITE}`);
  });

  it("R2: a faixa de 10 a 60 lista o aprovado para o humano conferir", () => {
    const [, faixa] = criterioDoBacktest(R2, LITE).linhas;
    expect(faixa).toContain("5 de 6 dispensados");
    expect(faixa).toContain(
      "aprovados (confira se são anúncio ou novidade para programador): 2d60c6bc (18, demo-visual)"
    );
  });

  it("R1 de 01/12: a resposta da RESERVA não conta como do modelo medido", () => {
    const c = criterioDoBacktest(R1, FLASH);

    expect(c.fechou).toBe(false);
    expect(c.linhas[0]).toContain(`1 de 3 aprovados pelo ${FLASH}`);
    expect(c.linhas[0]).toContain("dispensados: 1159a6c5 (1.081, para-desenvolvedor)");
    expect(c.linhas[0]).toContain(
      `sem veredito do ${FLASH}: a9943aa0 (1.208, demo-visual, respondido por ${LITE})`
    );
    expect(ultima(c.linhas)).toBe(
      `critério: NÃO FECHOU — 1 de referência dispensado(s); 1 de referência sem veredito do ${FLASH}`
    );
  });

  it("fecha quando as referências são TODAS aprovadas pelo modelo medido e a faixa de 10 a 60 tem veredito", () => {
    const c = criterioDoBacktest(FECHA, LITE);

    expect(c.fechou).toBe(true);
    expect(c.linhas[0]).toContain(`5 de 5 aprovados pelo ${LITE}`);
    expect(c.linhas[1]).toContain("2 de 3 dispensados");
    expect(c.linhas[1]).toContain("47cadc73 (15, demo-visual)");
    expect(c.linhas[2]).toBe(`- os outros 1: 1 aprovados, 0 dispensados, 0 sem veredito do ${LITE}`);
    expect(ultima(c.linhas)).toContain("critério: FECHOU nesta rodada");
    expect(ultima(c.linhas)).toContain("DUAS rodadas");
  });

  it.each([
    ["uma referência dispensada", (v: VideoDoBacktest[]) => (v[4] = { ...v[4], aprova: false })],
    ["uma referência sem veredito", (v: VideoDoBacktest[]) => (v[0] = { ...v[0], review: null, aprova: false })],
    [
      "uma referência respondida por outro modelo",
      (v: VideoDoBacktest[]) => (v[1] = { ...v[1], review: { classe: "demo-visual", modelo: FLASH } }),
    ],
    [
      "uma resposta guardada sem o modelo registrado",
      (v: VideoDoBacktest[]) => (v[2] = { ...v[2], review: { classe: "demo-visual" } }),
    ],
    ["um vídeo de 10 a 60 sem veredito", (v: VideoDoBacktest[]) => (v[7] = { ...v[7], review: null })],
  ])("%s → não fecha", (_nome, estraga) => {
    const videos = [...FECHA];
    estraga(videos);
    const c = criterioDoBacktest(videos, LITE);
    expect(c.fechou).toBe(false);
    expect(ultima(c.linhas).startsWith("critério: NÃO FECHOU — ")).toBe(true);
  });

  it("rodada sem referência não fecha: nada a aprovar não é aprovar tudo", () => {
    const c = criterioDoBacktest(
      FECHA.filter((v) => v.alcance < ALCANCE_DE_REFERENCIA),
      LITE
    );
    expect(c.fechou).toBe(false);
    expect(ultima(c.linhas)).toBe("critério: NÃO FECHOU — nenhum reel de alcance 1.000 ou mais na rodada");
  });

  it("rodada sem nenhum vídeo de 10 a 60 não fecha: falta o que barrar", () => {
    const c = criterioDoBacktest(
      FECHA.filter((v) => v.alcance >= ALCANCE_DE_REFERENCIA),
      LITE
    );
    expect(c.fechou).toBe(false);
    expect(ultima(c.linhas)).toBe("critério: NÃO FECHOU — nenhum reel de alcance 10 a 60 na rodada");
  });

  it("limites: 1.000 é referência e 999 não; 10 e 60 estão na faixa, 9 e 61 não", () => {
    expect(ALCANCE_DE_REFERENCIA).toBe(1000);
    expect(FAIXA_DE_DISPENSA).toEqual({ min: 10, max: 60 });
    const c = criterioDoBacktest(
      (
        [
          ["mil00000", 1000, "demo-visual", true, LITE],
          ["nove9999", 999, "demo-visual", true, LITE],
          ["dez00000", 10, "anuncio-corporativo", false, LITE],
          ["sessenta", 60, "anuncio-corporativo", false, LITE],
          ["nove0000", 9, "demo-visual", true, LITE],
          ["sessent1", 61, "demo-visual", true, LITE],
        ] as Linha[]
      ).map(video),
      LITE
    );
    expect(c.linhas[0]).toContain("1 de 1 aprovados");
    expect(c.linhas[1]).toContain("2 de 2 dispensados");
    expect(c.linhas[2]).toContain("os outros 3: 3 aprovados");
    expect(c.fechou).toBe(true);
  });
});
