// src/media/__tests__/tweet-reel-duracao.test.ts
//
// M-196 — PISO de duração do tweet-reel.
//
// O motor tinha teto (M-164, nasceu da final da copa cortada no ar) e NENHUM
// piso. Caso real 03/08/2026: dos 3 reels na fila, um tinha 10,2s — card de
// tweet ocupando ~45% da tela e quase nada de conteúdo. Isso queima duas
// coisas escassas: o slot da agenda e o compute do Trigger ($5/mês, e depois
// para). A régua tem dois níveis de propósito — recusar o inútil sem recusar
// o duvidoso, porque secar a fila também é falha.
import { describe, it, expect, afterEach } from "vitest";
import { judgeDuration, minSeconds } from "../tweet-reel-builder.js";

const ORIGINAL = process.env.TWEET_REEL_MIN_SECONDS;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.TWEET_REEL_MIN_SECONDS;
  else process.env.TWEET_REEL_MIN_SECONDS = ORIGINAL;
});

describe("M-196 — régua de duração do tweet-reel", () => {
  it("clipe de 4s é RECUSADO (não vira reel)", () => {
    expect(judgeDuration(4).tooShort).toBe(true);
  });

  it("o reel de 10,2s do caso real PASSA, mas sai com aviso", () => {
    // Decisão deliberada: 10s não é lixo garantido — um corte bom se sustenta.
    // Quem julga é o humano na prévia; o motor só não deixa passar em silêncio.
    const v = judgeDuration(10.2);
    expect(v.tooShort).toBe(false);
    expect(v.short).toBe(true);
  });

  it("reel na faixa que performa (35-55s) não gera aviso nenhum", () => {
    expect(judgeDuration(40)).toEqual({ tooShort: false, short: false });
    expect(judgeDuration(55)).toEqual({ tooShort: false, short: false });
  });

  it("34,9s ainda avisa; 35s já não — a fronteira é a da pesquisa do M-141", () => {
    expect(judgeDuration(34.9).short).toBe(true);
    expect(judgeDuration(35).short).toBe(false);
  });

  it("probe que FALHOU (null) não recusa nem acusa", () => {
    // Regressão a proteger: tratar "sem medida" como "curto" descartaria
    // material bom toda vez que o ffprobe engasgasse.
    expect(judgeDuration(null)).toEqual({ tooShort: false, short: false });
    expect(judgeDuration(Number.NaN)).toEqual({ tooShort: false, short: false });
  });

  it("o piso é ajustável por env sem tocar em código", () => {
    process.env.TWEET_REEL_MIN_SECONDS = "20";
    expect(minSeconds()).toBe(20);
    expect(judgeDuration(15).tooShort).toBe(true);
  });

  it("env inválida cai no default de 10s (nunca desliga o piso)", () => {
    process.env.TWEET_REEL_MIN_SECONDS = "abc";
    expect(minSeconds()).toBe(10);
    process.env.TWEET_REEL_MIN_SECONDS = "0";
    expect(minSeconds()).toBe(10);
    process.env.TWEET_REEL_MIN_SECONDS = "-5";
    expect(minSeconds()).toBe(10);
  });
});
