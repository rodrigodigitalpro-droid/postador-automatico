// src/media/__tests__/tweet-reel-amostras.test.ts
//
// Fase 14 (3d) — as contas PURAS das amostras que o dono aprova antes de ligar
// o vídeo novo (harness _amostras-3d.harness.test.ts): os três quadros, o
// instante da comparação, o mesmo instante do conteúdo no reel antigo e a
// sincronia da legenda queimada com a fala medida pelo detector.
import { describe, it, expect } from "vitest";
import {
  AMOSTRA_ANTES_DO_FIM,
  AMOSTRA_JANELA_DO_ATRASO,
  AMOSTRA_QUADRO_DA_ABERTURA,
  instanteDaComparacao,
  instanteNoAntigo,
  quadrosDaAmostra,
  sincroniaDaLegenda,
  trechosNoReel,
} from "../tweet-reel-amostras.js";
import { deslocarTelas } from "../tweet-reel-abertura.js";

describe("quadrosDaAmostra — logo depois da abertura, o meio e 2 s antes do fim", () => {
  it("num reel de 56,133 s (o 1159a6c5 com a abertura no resultado)", () => {
    expect(quadrosDaAmostra(56.133)).toEqual({ abertura: 1, meio: 28.067, fim: 54.133 });
  });

  it("o quadro do fim cai na janela do card final (os 2 s antes dos 0,3 s de respiro)", () => {
    const { fim } = quadrosDaAmostra(82.9);
    expect(fim).toBeCloseTo(82.9 - AMOSTRA_ANTES_DO_FIM, 6);
    expect(AMOSTRA_QUADRO_DA_ABERTURA).toBe(1);
  });

  it("reel curtíssimo: os instantes ficam dentro do vídeo e na ordem", () => {
    const q = quadrosDaAmostra(3);
    expect(q.abertura).toBe(0.75);
    expect(q.meio).toBe(1.5);
    expect(q.fim).toBe(1.5);
    expect(q.abertura).toBeLessThanOrEqual(q.meio);
    expect(q.fim).toBeLessThan(3);
  });

  it("duração inválida lança (sem duração não há o que mostrar)", () => {
    expect(() => quadrosDaAmostra(0)).toThrow(RangeError);
    expect(() => quadrosDaAmostra(Number.NaN)).toThrow(RangeError);
    expect(() => quadrosDaAmostra(-1)).toThrow(RangeError);
  });
});

describe("instanteDaComparacao — o meio do reel, ou a tela de legenda mais perto dele", () => {
  it("sem legenda: o meio", () => {
    expect(instanteDaComparacao(59.133)).toBe(29.567);
    expect(instanteDaComparacao(59.133, [])).toBe(29.567);
  });

  it("com legenda: o meio da tela cujo meio está mais perto do meio do reel", () => {
    const telas = [
      { start: 2, end: 5, lines: ["a"] },
      { start: 38, end: 41, lines: ["b"] }, // meio 39,5 — 1,5 s do meio (41)
      { start: 44, end: 46, lines: ["c"] }, // meio 45 — 4 s
    ];
    expect(instanteDaComparacao(82, telas)).toBe(39.5);
  });

  it("tela curta demais (pisca) não entra; tela que passa do fim é aparada", () => {
    const telas = [
      { start: 29.6, end: 30.2, lines: ["curta"] },
      { start: 10, end: 14, lines: ["longe"] },
      { start: 55, end: 70, lines: ["passa do fim"] }, // vira 55–60, meio 57,5
    ];
    expect(instanteDaComparacao(60, telas)).toBe(12);
    expect(instanteDaComparacao(60, [telas[0], telas[2]])).toBe(57.5);
  });

  it("duração inválida lança", () => {
    expect(() => instanteDaComparacao(0, [])).toThrow(RangeError);
  });
});

describe("instanteNoAntigo — o mesmo quadro do clipe no reel antigo", () => {
  it("sem corte, o mesmo instante", () => {
    expect(instanteNoAntigo(12.5, 0)).toBe(12.5);
  });

  it("com a abertura no resultado aos 3 s, o antigo está 3 s à frente", () => {
    expect(instanteNoAntigo(10, 3)).toBe(13);
    expect(instanteNoAntigo(0, 3)).toBe(3);
  });

  it("o antigo também pode ter começado depois do início do clipe", () => {
    expect(instanteNoAntigo(10, 3, 1.5)).toBe(11.5);
    expect(instanteNoAntigo(0, 0, 2)).toBe(0); // nunca antes do começo do antigo
  });
});

describe("trechosNoReel — a fala do clipe no tempo do reel", () => {
  const trechos = [
    { start: 0.4, end: 2.6 },
    { start: 2.9, end: 7.2 },
    { start: 80, end: 84 },
  ];

  it("sem corte, os trechos ficam e o que passa do fim do reel é aparado", () => {
    expect(trechosNoReel(trechos, 0, 82.9)).toEqual([
      { start: 0.4, end: 2.6 },
      { start: 2.9, end: 7.2 },
      { start: 80, end: 82.9 },
    ]);
  });

  it("com o reel começando aos 3 s: volta 3 s, o que ficou antes some e o que atravessa é aparado", () => {
    expect(trechosNoReel(trechos, 3, 79.9)).toEqual([
      { start: 0, end: 4.2 },
      { start: 77, end: 79.9 },
    ]);
  });

  it("trecho inválido é ignorado", () => {
    expect(
      trechosNoReel(
        [
          { start: 5, end: 4 },
          { start: Number.NaN, end: 1 },
          { start: 1, end: 2 },
        ],
        0,
        10
      )
    ).toEqual([{ start: 1, end: 2 }]);
  });
});

describe("sincroniaDaLegenda — a legenda queimada contra a fala medida", () => {
  it("legenda em cima da fala: tudo coberto, atraso pequeno", () => {
    const telas = [
      { start: 0.5, end: 3, lines: ["Olá"] },
      { start: 3, end: 6, lines: ["mundo"] },
    ];
    const trechos = [{ start: 0.3, end: 6 }];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.telas).toBe(2);
    expect(s.segundosDeTela).toBe(5.5);
    expect(s.segundosDeFala).toBe(5.7);
    expect(s.telaComFala).toBe(1);
    expect(s.falaComTela).toBe(0.965);
    expect(s.atrasos).toEqual([0.2]);
    expect(s.atrasoMediano).toBe(0.2);
  });

  it("legenda atrasada: o atraso positivo aparece e a tela invade o silêncio", () => {
    const telas = [
      { start: 2.5, end: 5.5, lines: ["frase 1"] },
      { start: 9.5, end: 12.5, lines: ["frase 2"] },
    ];
    const trechos = [
      { start: 1, end: 4 },
      { start: 8, end: 11 },
    ];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.atrasos).toEqual([1.5, 1.5]);
    expect(s.atrasoMediano).toBe(1.5);
    expect(s.telaComFala).toBe(0.5); // 3 dos 6 s de tela têm fala
    expect(s.falaComTela).toBe(0.5); // 3 dos 6 s de fala têm tela
  });

  it("trecho de fala sem tela na janela fica fora do atraso (e pesa na fala sem tela)", () => {
    const telas = [{ start: 0, end: 2, lines: ["a"] }];
    const trechos = [
      { start: 0.1, end: 2 },
      { start: 20, end: 24 }, // nenhuma tela até 4 s antes ou depois
    ];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.atrasos).toEqual([-0.1]);
    expect(s.falaComTela).toBe(0.322);
    expect(AMOSTRA_JANELA_DO_ATRASO).toBe(4);
  });

  it("respiração curta (menos de 1 s) não entra no atraso", () => {
    const s = sincroniaDaLegenda([{ start: 5, end: 6, lines: ["x"] }], [{ start: 4.6, end: 5.2 }]);
    expect(s.atrasos).toEqual([]);
    expect(s.atrasoMediano).toBeNull();
  });

  it("telas que se cruzam contam uma vez; sem tela e sem fala não há fração", () => {
    const cruzadas = sincroniaDaLegenda(
      [
        { start: 0, end: 4, lines: ["a"] },
        { start: 2, end: 6, lines: ["b"] },
      ],
      []
    );
    expect(cruzadas.segundosDeTela).toBe(6);
    expect(cruzadas.telaComFala).toBe(0);
    expect(cruzadas.falaComTela).toBeNull();
    const vazia = sincroniaDaLegenda([], [{ start: 1, end: 3 }]);
    expect(vazia.telaComFala).toBeNull();
    expect(vazia.falaComTela).toBe(0);
  });

  it("depois da abertura no resultado: as telas deslocadas e a fala no tempo do reel batem", () => {
    // Clipe: fala de 3,2 a 8,7 s; a montagem corta no início da fala (3,0 s).
    const telasDoClipe = [
      { start: 1, end: 2.5, lines: ["antes do corte"] },
      { start: 3.4, end: 6, lines: ["frase inteira"] },
      { start: 6, end: 8.8, lines: ["continua"] },
    ];
    const trechosDoClipe = [{ start: 3.2, end: 8.7 }];
    const telas = deslocarTelas(telasDoClipe, 3, trechosDoClipe);
    const trechos = trechosNoReel(trechosDoClipe, 3, 30);
    const s = sincroniaDaLegenda(telas, trechos);
    expect(telas).toHaveLength(2);
    expect(s.atrasos).toEqual([0.2]);
    expect(s.telaComFala).toBeGreaterThan(0.9);
  });
});
