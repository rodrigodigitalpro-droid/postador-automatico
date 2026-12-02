// src/media/__tests__/video-cover.test.ts
//
// M-196 — capa do reel extraída do próprio vídeo.
//
// O que estes testes travam é a ESCOLHA DO INSTANTE. A extração em si é
// ffmpeg (testada de fato rodando o motor, não em unidade), mas o instante é
// regra de negócio: pegar o frame 0 devolvia fade-in/tela preta — foi por isso
// que a capa "existia" e mesmo assim não representava nada.
import { describe, it, expect } from "vitest";
import { coverTimestampFor } from "../video-cover.js";

describe("M-196 — instante da capa", () => {
  it("NUNCA usa o frame 0 (fade-in/preto/logo)", () => {
    // O bug que motivou a fração: instante 0 num reel do radar pega a tela
    // preta do letterbox antes do clipe entrar.
    expect(coverTimestampFor(60)).toBeGreaterThan(0);
    expect(coverTimestampFor(1)).toBeGreaterThan(0);
    expect(coverTimestampFor(0.2)).toBeGreaterThan(0);
  });

  it("pega a ~15% da duração num reel de tamanho normal", () => {
    expect(coverTimestampFor(40)).toBeCloseTo(6, 5);
    expect(coverTimestampFor(55)).toBeCloseTo(8.25, 5);
  });

  it("respeita o piso de 0,5s em vídeo curtíssimo", () => {
    // 15% de 2s = 0,3s — cedo demais, ainda pode ser fade-in.
    expect(coverTimestampFor(2)).toBe(0.5);
  });

  it("duração ausente/inválida cai no piso, não quebra", () => {
    // O probe do ffprobe devolve null quando falha; a capa não pode sumir por
    // causa disso — extrai do começo (com o piso) e segue.
    expect(coverTimestampFor(null)).toBe(0.5);
    expect(coverTimestampFor(undefined)).toBe(0.5);
    expect(coverTimestampFor(0)).toBe(0.5);
    expect(coverTimestampFor(-10)).toBe(0.5);
    expect(coverTimestampFor(Number.NaN)).toBe(0.5);
  });

  it("o instante SEMPRE cai dentro do vídeo (nunca depois do fim)", () => {
    // Invariante: frame fora do arquivo = ffmpeg devolve nada = reel sem capa.
    for (const dur of [0.6, 1, 3, 10, 35, 55, 300]) {
      expect(coverTimestampFor(dur)).toBeLessThan(dur);
    }
  });
});

// Fase 14 (3c) — com a abertura no resultado, o reel abre no resultado e a
// montagem pede a capa logo depois dele (~0,6 s), não a 15% do vídeo.
describe("fase 14 (3c) — instante pedido por quem chama", () => {
  it("vale o instante pedido quando cai dentro do vídeo", () => {
    expect(coverTimestampFor(31.4, 0.6)).toBe(0.6);
    expect(coverTimestampFor(31.4, 1.8)).toBe(1.8);
    // sem duração medida, o instante pedido vale do mesmo jeito
    expect(coverTimestampFor(null, 0.6)).toBe(0.6);
  });

  it("com o mesmo piso de 0,5 s (nunca o frame 0)", () => {
    expect(coverTimestampFor(31.4, 0)).toBe(0.5);
    expect(coverTimestampFor(31.4, 0.2)).toBe(0.5);
  });

  it("ausente, inválido, negativo ou depois do fim: a regra de sempre (15%)", () => {
    for (const at of [undefined, null, Number.NaN, -1, 40, 45, Number.POSITIVE_INFINITY]) {
      expect(coverTimestampFor(40, at)).toBeCloseTo(6, 5);
    }
  });
});
