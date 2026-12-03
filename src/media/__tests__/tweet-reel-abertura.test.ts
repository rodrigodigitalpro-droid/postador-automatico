// src/media/__tests__/tweet-reel-abertura.test.ts
//
// Fase 14 (3c) — ABERTURA NO RESULTADO: as regras PURAS de
// src/media/tweet-reel-abertura.ts.
//
// Regra travada:
//   • flag TWEET_REEL_COLD_OPEN no default (off): ninguém pede abertura; com
//     "on", só a fila automática da conta do dono (o clique manual do /radar e
//     a conta de cliente nunca);
//   • corta só a ABERTURA: o quadro do resultado da conferência visual (2c),
//     fora do quadro 0, até os 5 s do clipe (no X, o 2º quadro, aos ~3 s) e
//     nos primeiros 40% do vídeo (revisão do 3c: o juiz aponta o resultado
//     mais forte, e o quadro seguinte ao de ~3 s já vem entre 6 e 27 s);
//   • no meio de uma fala medida pelo detector (2b), recua até 1,5 s para o
//     começo dela (com 0,2 s de folga); fala que começou antes disso: não
//     corta. Sem a medida de fala: não corta;
//   • corte de menos de meio segundo, ou reel abaixo do piso: não corta;
//   • o FIM nunca muda: duração = min(fonte, teto) − início;
//   • legendas voltam o mesmo tanto (antes do início somem; a que atravessa é
//     encurtada, e some sem fala medida depois do corte), a capa sai logo
//     depois do resultado e o card ganha o aviso do corte.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  ABERTURA_FOLGA_DA_FALA,
  ABERTURA_FRACAO_MAXIMA,
  ABERTURA_RECUO_MAXIMO,
  ABERTURA_RESULTADO_MAXIMO,
  ABERTURA_TELA_MINIMA,
  CAPA_DEPOIS_DO_RESULTADO,
  aberturaNoResultadoNaMontagem,
  capaDaAbertura,
  decidirAbertura,
  deslocarTelas,
  duracaoDoReel,
  formatarAbertura,
  inicioDoReel,
  notaDaAbertura,
  pedidoDeAbertura,
  trechosDeFalaDaLegenda,
  tweetReelColdOpenEnabled,
  type AberturaDecidida,
  type PedidoDeAbertura,
} from "../tweet-reel-abertura.js";
import type { SpeechSegment } from "../speech-check.js";
import type { LegendaVeredito, SubtitleCue } from "../tweet-reel-subtitles.js";
import type { RadarClipOutcome, RadarClipReview } from "../../generation/visual-qa.js";

const ENV_ORIGINAL = process.env.TWEET_REEL_COLD_OPEN;
afterEach(() => {
  if (ENV_ORIGINAL === undefined) delete process.env.TWEET_REEL_COLD_OPEN;
  else process.env.TWEET_REEL_COLD_OPEN = ENV_ORIGINAL;
  vi.restoreAllMocks();
});

/** Clipe de 60 s, teto de 300 s e piso de 10 s (os defaults do montador). */
const CLIPE = { duracaoDaFonte: 60, maxSeconds: 300, minSeconds: 10 };

/** O resultado no 2º quadro: o keyframe seguinte ao da abertura, aos ~3 s no X. */
const pedido = (p: Partial<PedidoDeAbertura> = {}): PedidoDeAbertura => ({
  resultadoEmSegundos: 3.003,
  quadroDoResultado: 1,
  trechosDoDetector: [],
  ...p,
});

const corta = (d: AberturaDecidida) => {
  expect(d.corta, d.motivo).toBe(true);
  return d as Extract<AberturaDecidida, { corta: true }>;
};
const naoCorta = (d: AberturaDecidida) => {
  expect(d.corta).toBe(false);
  return d.motivo;
};

describe("fase 14 (3c) — flag TWEET_REEL_COLD_OPEN e quem pede a abertura", () => {
  it("default off: nem a fila automática do dono pede", () => {
    delete process.env.TWEET_REEL_COLD_OPEN;
    expect(tweetReelColdOpenEnabled()).toBe(false);
    expect(aberturaNoResultadoNaMontagem({ dono: true, manual: false })).toBe(false);
  });

  it("on: só a fila automática do dono; clique manual e conta de cliente nunca", () => {
    process.env.TWEET_REEL_COLD_OPEN = "on";
    expect(aberturaNoResultadoNaMontagem({ dono: true, manual: false })).toBe(true);
    expect(aberturaNoResultadoNaMontagem({ dono: true, manual: true })).toBe(false);
    expect(aberturaNoResultadoNaMontagem({ dono: false, manual: false })).toBe(false);
    expect(aberturaNoResultadoNaMontagem({ dono: false, manual: true })).toBe(false);
  });

  it("off explícito e valor inválido (com aviso): desligada", () => {
    process.env.TWEET_REEL_COLD_OPEN = "off";
    expect(aberturaNoResultadoNaMontagem({ dono: true, manual: false })).toBe(false);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.TWEET_REEL_COLD_OPEN = "sim";
    expect(tweetReelColdOpenEnabled()).toBe(false);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("TWEET_REEL_COLD_OPEN"));
  });
});

describe("fase 14 (3c) — decidirAbertura: quando corta", () => {
  it("caminho feliz: resultado no 2º quadro (~3 s, o keyframe seguinte no X), sem fala → o reel começa nele", () => {
    const d = corta(decidirAbertura(pedido(), CLIPE));
    expect(d.startAt).toBe(3.003);
    expect(d.recuo).toBe(0);
    expect(d.resultadoEmSegundos).toBe(3.003);
    expect(d.motivo).toBe("o reel começa aos 3,0 s do clipe, no resultado");
  });

  it("o limite da abertura é 5 s: um 3º quadro aos 4 ou aos 5 s (keyframes mais densos que os do X) ainda corta", () => {
    expect(ABERTURA_RESULTADO_MAXIMO).toBe(5);
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 4, quadroDoResultado: 2 }), CLIPE)).startAt).toBe(4);
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 5, quadroDoResultado: 2 }), CLIPE)).startAt).toBe(5);
  });

  it("fala só fora do instante (antes e depois): começa no resultado", () => {
    const trechos: SpeechSegment[] = [
      { start: 0.4, end: 2.2 },
      { start: 4, end: 9 },
    ];
    expect(corta(decidirAbertura(pedido({ trechosDoDetector: trechos }), CLIPE)).startAt).toBe(3.003);
  });

  it("a fala termina exatamente no instante: começa no resultado (a frase já acabou)", () => {
    const d = corta(decidirAbertura(pedido({ trechosDoDetector: [{ start: 1, end: 3.003 }] }), CLIPE));
    expect(d.startAt).toBe(3.003);
  });

  it("no meio de uma fala que começou 1 s antes: recua para o começo dela, com 0,2 s de folga", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.6, end: 8 }] }), CLIPE)
    );
    expect(d.startAt).toBe(3.4);
    expect(d.recuo).toBe(1.2);
    expect(d.motivo).toBe(
      "o reel começa aos 3,4 s do clipe, 1,2 s antes do resultado (aos 4,6 s), no início da fala"
    );
  });

  it("fala que começou EXATAMENTE 1,5 s antes: corta, e o recuo total não passa de 1,5 s (a folga encolhe)", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.1, end: 8 }] }), CLIPE)
    );
    expect(d.startAt).toBe(3.1);
    expect(d.recuo).toBe(ABERTURA_RECUO_MAXIMO);
  });

  it("fala que começou 1,4 s antes: o início fica entre o começo da fala e a folga inteira", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.2, end: 8 }] }), CLIPE)
    );
    expect(d.startAt).toBe(3.1);
    expect(d.startAt).toBeLessThanOrEqual(3.2);
    expect(d.startAt).toBeGreaterThanOrEqual(3.2 - ABERTURA_FOLGA_DA_FALA);
  });

  it("a fala começa logo DEPOIS do instante (dentro da folga): o início recua para a folga, sem comer a 1ª sílaba", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 4.7, end: 8 }] }), CLIPE)
    );
    expect(d.startAt).toBe(4.5);
    expect(d.recuo).toBe(0.1);
  });

  it("trechos que quase se tocam contam como uma fala só (a folga nunca cai dentro de outra fala)", () => {
    // Separados, o instante 4,5 cairia no 2º trecho (começou 0,4 s antes) e o
    // início em 3,9 — no meio do 1º. Juntos, a fala começou 1,5 s antes.
    const d = corta(
      decidirAbertura(
        pedido({
          resultadoEmSegundos: 4.5,
          trechosDoDetector: [
            { start: 3, end: 4 },
            { start: 4.1, end: 6 },
          ],
        }),
        CLIPE
      )
    );
    expect(d.startAt).toBe(3);
  });

  it("trechos fora de ordem e inválidos não atrapalham", () => {
    const d = corta(
      decidirAbertura(
        pedido({
          resultadoEmSegundos: 4.6,
          trechosDoDetector: [
            { start: 20, end: 25 },
            { start: Number.NaN, end: 5 },
            { start: 5, end: 4 },
            { start: 3.6, end: 8 },
          ],
        }),
        CLIPE
      )
    );
    expect(d.startAt).toBe(3.4);
  });

  it("o quadro no limite dos 40% ainda corta (clipe curto, com piso baixo)", () => {
    // 12,5 s de clipe: 40% = 5 s, o mesmo limite da abertura.
    const curto = { duracaoDaFonte: 12.5, maxSeconds: 300, minSeconds: 5 };
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 5, quadroDoResultado: 2 }), curto)).startAt).toBe(5);
  });

  it("clipe acima do teto: os 40% contam sobre o trecho que vira reel (o teto)", () => {
    // Teto de 10 s num clipe de 400 s: 40% do teto = 4 s (dos 400 s seriam 160).
    const longo = { duracaoDaFonte: 400, maxSeconds: 10, minSeconds: 5 };
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 4 }), longo)).startAt).toBe(4);
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 4.1 }), longo));
  });
});

describe("fase 14 (3c, revisão) — o corte só tira a ABERTURA", () => {
  // Os dois cortes grandes da medição do 3c, com os quadros e a fala medidos
  // no backtest do 2c: o juiz aponta o PRIMEIRO quadro do resultado MAIS FORTE,
  // e entre o quadro de 3 s e o seguinte há trecho que ele não viu.
  it("e316969e (r1): quadro 2 aos 15 s de 65 s — a máquina já abre funcionando: não corta", () => {
    const clipe = { duracaoDaFonte: 65.062313, maxSeconds: 300, minSeconds: 10 };
    // dentro dos 40% (26 s): a regra de antes cortava 15 s
    expect(15).toBeLessThanOrEqual(ABERTURA_FRACAO_MAXIMA * clipe.duracaoDaFonte);
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 15, quadroDoResultado: 2 }), clipe))).toBe(
      "o resultado aparece aos 15,0 s, depois da abertura (até 5,0 s): o quadro aponta o resultado mais forte, não o fim de uma introdução, e o corte tiraria trecho que a conferência não viu"
    );
  });

  it("48ef9d95 (r2): quadro 3 aos 21 s de 54 s — sairia a cartela que explica a tela: não corta", () => {
    const clipe = { duracaoDaFonte: 54.122667, maxSeconds: 300, minSeconds: 10 };
    expect(21).toBeLessThanOrEqual(ABERTURA_FRACAO_MAXIMA * clipe.duracaoDaFonte);
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 21, quadroDoResultado: 3 }), clipe))).toContain(
      "depois da abertura (até 5,0 s)"
    );
  });

  it("o 3º quadro de um clipe curto do X (aos 6 s) e o 2º de um clipe de keyframes raros (aos 10 s): não corta", () => {
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 6, quadroDoResultado: 2 }), { ...CLIPE, duracaoDaFonte: 17.7 }));
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 10, quadroDoResultado: 1 }), CLIPE));
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 5.01, quadroDoResultado: 2 }), CLIPE));
  });

  it("os cortes de 3 s da medição continuam (1159a6c5: fade preto; 189cc76f: abertura desfocada, fala só depois)", () => {
    expect(
      corta(decidirAbertura(pedido({ resultadoEmSegundos: 3 }), { ...CLIPE, duracaoDaFonte: 59.157333 })).startAt
    ).toBe(3);
    const fala189: SpeechSegment[] = [
      { start: 5.06, end: 6.14 },
      { start: 8.77, end: 9.54 },
    ];
    expect(
      corta(
        decidirAbertura(pedido({ resultadoEmSegundos: 3, trechosDoDetector: fala189 }), {
          ...CLIPE,
          duracaoDaFonte: 38.677333,
        })
      ).startAt
    ).toBe(3);
  });
});

describe("fase 14 (3c) — decidirAbertura: quando NÃO corta (a abertura de sempre)", () => {
  it("sem conferência ou sem quadro do resultado", () => {
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: null, quadroDoResultado: null }), CLIPE))).toBe(
      "a conferência visual não apontou o quadro do resultado"
    );
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: Number.NaN }), CLIPE));
    naoCorta(decidirAbertura(pedido({ quadroDoResultado: null }), CLIPE));
  });

  it("quadro 0 (ou instante 0): o resultado já está na abertura", () => {
    expect(naoCorta(decidirAbertura(pedido({ quadroDoResultado: 0, resultadoEmSegundos: 0 }), CLIPE))).toBe(
      "o resultado já está na abertura do vídeo"
    );
    naoCorta(decidirAbertura(pedido({ quadroDoResultado: 0 }), CLIPE));
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 0 }), CLIPE));
  });

  it("duração do clipe desconhecida", () => {
    for (const duracaoDaFonte of [null, 0, Number.NaN]) {
      expect(naoCorta(decidirAbertura(pedido(), { ...CLIPE, duracaoDaFonte }))).toBe(
        "a duração do clipe é desconhecida"
      );
    }
  });

  it("resultado depois dos primeiros 40% do vídeo (clipe curto, com piso baixo)", () => {
    expect(ABERTURA_FRACAO_MAXIMA).toBe(0.4);
    // 12 s de clipe: 40% = 4,8 s, antes do limite da abertura.
    const curto = { duracaoDaFonte: 12, maxSeconds: 300, minSeconds: 5 };
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 4.9, quadroDoResultado: 2 }), curto))).toBe(
      "o resultado aparece aos 4,9 s, depois dos primeiros 40% do vídeo (até 4,8 s)"
    );
  });

  it("sem a medida do detector de fala", () => {
    expect(naoCorta(decidirAbertura(pedido({ trechosDoDetector: null }), CLIPE))).toBe(
      "sem a medida do detector de fala não dá para saber se o corte partiria uma frase"
    );
  });

  it("pedido incompleto vindo de JavaScript (harness): não corta e não quebra", () => {
    const semTrechos = { resultadoEmSegundos: 3.6, quadroDoResultado: 1 } as unknown as PedidoDeAbertura;
    expect(naoCorta(decidirAbertura(semTrechos, CLIPE))).toContain("sem a medida do detector de fala");
    const semQuadro = { resultadoEmSegundos: 3.6, trechosDoDetector: [] } as unknown as PedidoDeAbertura;
    expect(naoCorta(decidirAbertura(semQuadro, CLIPE))).toBe(
      "a conferência visual não apontou o quadro do resultado"
    );
  });

  it("no meio de uma fala que começou mais de 1,5 s antes: a frase ficaria pela metade", () => {
    const motivo = naoCorta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.09, end: 8 }] }), CLIPE)
    );
    expect(motivo).toBe(
      "o resultado (aos 4,6 s) cai no meio de uma fala que começou 1,51 s antes — o recuo máximo é de 1,5 s e o corte deixaria a frase pela metade"
    );
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 0.5, end: 30 }] }), CLIPE));
  });

  it("corte de menos de meio segundo", () => {
    // Fala desde 0,5 s e o resultado aos 1,8 s: o início recuaria para 0,3 s.
    expect(
      naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 1.8, quadroDoResultado: 1, trechosDoDetector: [{ start: 0.5, end: 3 }] }), CLIPE))
    ).toBe("o corte seria de só 0,3 s");
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 0.4, quadroDoResultado: 1 }), CLIPE));
  });

  it("o reel ficaria abaixo do piso do montador", () => {
    // 14 s de clipe, resultado aos 5 s (dentro dos 40%): sobrariam 9 s < 10 s.
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 5 }), { ...CLIPE, duracaoDaFonte: 14 }))).toBe(
      "o reel ficaria com 9,0 s, abaixo do piso de 10,0 s"
    );
    // 16 s: sobram 11 s — corta.
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 5 }), { ...CLIPE, duracaoDaFonte: 16 })).startAt).toBe(5);
  });
});

describe("fase 14 (3c) — o FIM nunca é cortado: duração = min(fonte, teto) − início", () => {
  const reel = (sourceSeconds: number | null, abertura?: AberturaDecidida | null) => ({
    sourceSeconds,
    trimmed: sourceSeconds !== null && sourceSeconds > 300 + 1,
    maxSeconds: 300,
    abertura,
  });

  it.each([
    [60, 3],
    [40, 3.003],
    [16, 5],
    [173, 4.5],
    [299.5, 2.5],
  ])("clipe de %s s cortado em %s s: o reel termina no fim do clipe", (fonte, inicio) => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: inicio, quadroDoResultado: 2 }), {
        ...CLIPE,
        duracaoDaFonte: fonte,
      })
    );
    expect(d.startAt).toBe(inicio);
    expect(duracaoDoReel(reel(fonte, d))).toBeCloseTo(fonte - inicio, 9);
    // começo + duração = o fim do clipe, o mesmo de sem abertura
    expect(d.startAt + duracaoDoReel(reel(fonte, d))!).toBeCloseTo(duracaoDoReel(reel(fonte))!, 9);
  });

  it("clipe acima do teto: o reel termina no teto, como sempre (a legenda e os quadros cobrem até ele)", () => {
    const d = corta(decidirAbertura(pedido({ resultadoEmSegundos: 3 }), { ...CLIPE, duracaoDaFonte: 400 }));
    expect(duracaoDoReel(reel(400))).toBe(300);
    expect(duracaoDoReel(reel(400, d))).toBe(297);
    expect(d.startAt + duracaoDoReel(reel(400, d))!).toBe(300);
  });

  it("sem abertura (ausente, null ou sem corte): a conta de sempre", () => {
    expect(duracaoDoReel(reel(40))).toBe(40);
    expect(duracaoDoReel(reel(40, null))).toBe(40);
    expect(duracaoDoReel(reel(40, { corta: false, motivo: "x" }))).toBe(40);
    expect(duracaoDoReel(reel(null, null))).toBeNull();
    expect(inicioDoReel({})).toBe(0);
    expect(inicioDoReel({ abertura: { corta: false, motivo: "x" } })).toBe(0);
  });
});

describe("fase 14 (3c) — legendas, capa e log andam junto", () => {
  const T = (start: number, end: number, texto = `${start}-${end}`): SubtitleCue => ({
    start,
    end,
    lines: [texto],
  });

  it("telas voltam o mesmo tanto; a que ficaria antes some; a que atravessa é encurtada", () => {
    const telas = [T(0, 2), T(3, 5), T(4, 6.5), T(6, 8.25), T(30, 33)];
    expect(deslocarTelas(telas, 5)).toEqual([
      { start: 0, end: 1.5, lines: ["4-6.5"] },
      { start: 1, end: 3.25, lines: ["6-8.25"] },
      { start: 25, end: 28, lines: ["30-33"] },
    ]);
  });

  it("a que atravessa e ficaria menos de 0,8 s na tela some (pisca e a fala dela saiu no corte)", () => {
    expect(ABERTURA_TELA_MINIMA).toBe(0.8);
    expect(deslocarTelas([T(3, 5.79), T(3, 5.8), T(5.5, 5.9)], 5)).toEqual([
      { start: 0, end: 0.8, lines: ["3-5.8"] },
      // a que começa depois do corte fica, mesmo curta: não foi encurtada
      { start: 0.5, end: 0.9, lines: ["5.5-5.9"] },
    ]);
  });

  it("início 0 ou inválido: as telas como vieram", () => {
    const telas = [T(0, 2), T(3, 5)];
    for (const inicio of [0, -1, Number.NaN]) {
      expect(deslocarTelas(telas, inicio)).toEqual(telas);
      expect(deslocarTelas(telas, inicio, [])).toEqual(telas);
    }
  });

  // Revisão do 3c — o caso da revisão, no limite da abertura: fala medida de
  // 1,0 a 2,4 s, o resultado aos 3 s em silêncio (o corte fica em 3 s) e a
  // tela do Gemini atrasada, de 1,5 a 4,2 s. Sem os trechos ela ficava 1,2 s no
  // começo do reel, com a frase que ficou antes do corte e sem o áudio dela.
  it("com os trechos do detector: a tela que atravessa o início sem fala depois do corte some", () => {
    const telas = [T(1.5, 4.2, "a frase de antes do corte"), T(6, 8, "a frase seguinte")];
    const fala: SpeechSegment[] = [
      { start: 1, end: 2.4 },
      { start: 5.8, end: 7.6 },
    ];
    const d = corta(decidirAbertura(pedido({ resultadoEmSegundos: 3, trechosDoDetector: fala }), CLIPE));
    expect(d.startAt).toBe(3);
    expect(deslocarTelas(telas, d.startAt, fala)).toEqual([{ start: 3, end: 5, lines: ["a frase seguinte"] }]);
    // sem os trechos, a regra de antes (só a duração mínima) a mantinha
    expect(deslocarTelas(telas, d.startAt)).toEqual([
      { start: 0, end: 1.2, lines: ["a frase de antes do corte"] },
      { start: 3, end: 5, lines: ["a frase seguinte"] },
    ]);
    // a fala que termina exatamente no corte também ficou antes dele
    expect(deslocarTelas(telas, 3, [{ start: 1, end: 3 }])).toEqual([
      { start: 3, end: 5, lines: ["a frase seguinte"] },
    ]);
    // [] = o detector não ouviu fala nenhuma: a tela que atravessa some
    expect(deslocarTelas(telas, 3, [])).toEqual([{ start: 3, end: 5, lines: ["a frase seguinte"] }]);
  });

  it("com os trechos do detector: a tela que o Gemini adiantou (fala logo depois do corte) fica", () => {
    // O resultado aos 3 s em silêncio; a fala começa aos 3,4 s e a tela dela,
    // adiantada, aos 2,6 s.
    const telas = [T(2.6, 5, "olha o que ele faz")];
    const fala: SpeechSegment[] = [{ start: 3.4, end: 4.8 }];
    expect(deslocarTelas(telas, 3, fala)).toEqual([{ start: 0, end: 2, lines: ["olha o que ele faz"] }]);
    // o recuo para o começo da fala (0,2 s antes dela): a tela da fala fica
    const recuo = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.6, end: 8 }] }), CLIPE)
    );
    expect(
      deslocarTelas([T(3.2, 6, "a frase do recuo")], recuo.startAt, [{ start: 3.6, end: 8 }])
    ).toEqual([{ start: 0, end: 2.6, lines: ["a frase do recuo"] }]);
    // trechos inválidos não contam como fala; a régua de 0,8 s continua valendo
    expect(deslocarTelas(telas, 3, [{ start: Number.NaN, end: 4 }])).toEqual([]);
    expect(deslocarTelas([T(2.6, 3.7)], 3, fala)).toEqual([]);
  });

  it("capa: logo depois do resultado, que agora abre o reel; sem corte, a de sempre", () => {
    expect(CAPA_DEPOIS_DO_RESULTADO).toBe(0.6);
    const semRecuo = corta(decidirAbertura(pedido(), CLIPE));
    expect(capaDaAbertura(semRecuo)).toBe(0.6);
    const comRecuo = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.6, end: 8 }] }), CLIPE)
    );
    expect(capaDaAbertura(comRecuo)).toBe(1.8);
    expect(capaDaAbertura(undefined)).toBeUndefined();
    expect(capaDaAbertura(null)).toBeUndefined();
    expect(capaDaAbertura({ corta: false, motivo: "x" })).toBeUndefined();
  });

  it("log: uma linha que diz o que aconteceu", () => {
    expect(formatarAbertura(corta(decidirAbertura(pedido(), CLIPE)))).toBe(
      "fase 14 (3c): abertura no resultado — o reel começa aos 3,0 s do clipe, no resultado"
    );
    expect(formatarAbertura({ corta: false, motivo: "o resultado já está na abertura do vídeo" })).toBe(
      "fase 14 (3c): abertura de sempre — o resultado já está na abertura do vídeo"
    );
  });

  it("aviso do card (revisão do 3c): o corte da abertura não é surpresa; sem corte, nada", () => {
    expect(notaDaAbertura(corta(decidirAbertura(pedido(), CLIPE)))).toBe(
      "[Editor de montagem] Abertura no resultado: o reel começa aos 3,0 s do clipe, no resultado que a conferência visual viu — o começo do clipe ficou de fora. Assista à prévia antes de aprovar; se faltar contexto, descarte."
    );
    const comRecuo = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 4.6, trechosDoDetector: [{ start: 3.6, end: 8 }] }), CLIPE)
    );
    expect(notaDaAbertura(comRecuo)).toBe(
      "[Editor de montagem] Abertura no resultado: o reel começa aos 3,4 s do clipe, 1,2 s antes do resultado que a conferência visual viu (aos 4,6 s), no início de uma fala — o começo do clipe ficou de fora. Assista à prévia antes de aprovar; se faltar contexto, descarte."
    );
    // o prefixo que o painel (M-161) mostra no card pendente
    expect(notaDaAbertura(comRecuo)!.startsWith("[Editor")).toBe(true);
    expect(notaDaAbertura(undefined)).toBeNull();
    expect(notaDaAbertura(null)).toBeNull();
    expect(notaDaAbertura({ corta: false, motivo: "o resultado já está na abertura do vídeo" })).toBeNull();
  });
});

describe("fase 14 (3c) — o pedido a partir da conferência (2c) e da legenda (2b)", () => {
  const REVIEW: RadarClipReview = {
    texto_na_tela: "pouco",
    idioma_do_texto: "en",
    entende_so_pela_imagem: true,
    apelo_visual: 8,
    classe: "demo-visual",
    quadro_do_resultado: 2,
    motivo: "Um carro vermelho numa estrada renderizada em tempo real.",
  };
  const CONFERIDO: RadarClipOutcome = { kind: "conferido", review: REVIEW, resultadoEmSegundos: 12 };
  const TRECHOS: SpeechSegment[] = [{ start: 4, end: 9.5 }];
  const MEDIDA = { speechSeconds: 5.5, ratio: 0.3, longestRun: 5.5, pMax: 1, segments: TRECHOS };
  const COM_FALA: LegendaVeredito = {
    kind: "legendas",
    cues: [{ start: 4, end: 9.5, lines: ["Olha isso"] }],
    fala: { classe: "fala", medida: MEDIDA },
  };

  it("conferido + medida de fala → o quadro, o instante e os trechos", () => {
    expect(pedidoDeAbertura(CONFERIDO, COM_FALA)).toEqual({
      resultadoEmSegundos: 12,
      quadroDoResultado: 2,
      trechosDoDetector: TRECHOS,
    });
  });

  it("conferência ausente, sem veredito ou com o juiz fora: sem quadro do resultado", () => {
    const outros: Array<RadarClipOutcome | null | undefined> = [
      null,
      undefined,
      { kind: "sem-quadros" },
      { kind: "sem-veredito" },
      { kind: "juiz-indisponivel", causa: "erro-api" },
      { kind: "juiz-indisponivel", causa: "sem-cota" },
    ];
    for (const conferencia of outros) {
      const p = pedidoDeAbertura(conferencia, COM_FALA);
      expect(p.resultadoEmSegundos).toBeNull();
      expect(p.quadroDoResultado).toBeNull();
      expect(naoCorta(decidirAbertura(p, CLIPE))).toBe(
        "a conferência visual não apontou o quadro do resultado"
      );
    }
  });

  it("conferido sem quadro do resultado: idem", () => {
    const p = pedidoDeAbertura(
      { kind: "conferido", review: { ...REVIEW, quadro_do_resultado: null }, resultadoEmSegundos: null },
      COM_FALA
    );
    expect(p).toEqual({ resultadoEmSegundos: null, quadroDoResultado: null, trechosDoDetector: TRECHOS });
  });

  it("trechos de fala: medida → os trechos; sem faixa de áudio → []; sem conclusão do detector → null", () => {
    expect(trechosDeFalaDaLegenda(COM_FALA)).toEqual(TRECHOS);
    expect(trechosDeFalaDaLegenda({ kind: "sem-fala", fala: { classe: "sem-audio", medida: null } })).toEqual([]);
    expect(
      trechosDeFalaDaLegenda({ kind: "sem-fala", fala: { classe: "sem-fala", medida: { ...MEDIDA, segments: [] } } })
    ).toEqual([]);
    expect(trechosDeFalaDaLegenda({ kind: "sem-fala" })).toBeNull();
    expect(trechosDeFalaDaLegenda({ kind: "legendas", cues: [] })).toBeNull();
    expect(trechosDeFalaDaLegenda({ kind: "sem-fala", fala: { classe: "duvidoso", medida: null } })).toBeNull();
    expect(trechosDeFalaDaLegenda(null)).toBeNull();
    expect(trechosDeFalaDaLegenda(undefined)).toBeNull();
  });
});
