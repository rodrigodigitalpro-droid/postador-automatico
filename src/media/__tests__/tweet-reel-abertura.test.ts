// src/media/__tests__/tweet-reel-abertura.test.ts
//
// Fase 14 (3c) — ABERTURA NO RESULTADO: as regras PURAS de
// src/media/tweet-reel-abertura.ts.
//
// Regra travada:
//   • flag TWEET_REEL_COLD_OPEN no default (off): ninguém pede abertura; com
//     "on", só a fila automática da conta do dono (o clique manual do /radar e
//     a conta de cliente nunca);
//   • corta só com o quadro do resultado da conferência visual (2c), fora da
//     abertura e nos primeiros 40% do vídeo;
//   • no meio de uma fala medida pelo detector (2b), recua até 1,5 s para o
//     começo dela (com 0,2 s de folga); fala que começou antes disso: não
//     corta. Sem a medida de fala: não corta;
//   • corte de menos de meio segundo, ou reel abaixo do piso: não corta;
//   • o FIM nunca muda: duração = min(fonte, teto) − início;
//   • legendas voltam o mesmo tanto (antes do início somem; a que atravessa é
//     encurtada) e a capa sai logo depois do resultado.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  ABERTURA_FOLGA_DA_FALA,
  ABERTURA_FRACAO_MAXIMA,
  ABERTURA_RECUO_MAXIMO,
  ABERTURA_TELA_MINIMA,
  CAPA_DEPOIS_DO_RESULTADO,
  aberturaNoResultadoNaMontagem,
  capaDaAbertura,
  decidirAbertura,
  deslocarTelas,
  duracaoDoReel,
  formatarAbertura,
  inicioDoReel,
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

/** O resultado no 3º quadro (8,571 s num clipe de 60 s: 0, 3 e depois de 60/7 em 60/7). */
const pedido = (p: Partial<PedidoDeAbertura> = {}): PedidoDeAbertura => ({
  resultadoEmSegundos: 8.571,
  quadroDoResultado: 2,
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
  it("caminho feliz: resultado no 3º quadro, sem fala → o reel começa nele", () => {
    const d = corta(decidirAbertura(pedido(), CLIPE));
    expect(d.startAt).toBe(8.571);
    expect(d.recuo).toBe(0);
    expect(d.resultadoEmSegundos).toBe(8.571);
    expect(d.motivo).toBe("o reel começa aos 8,6 s do clipe, no resultado");
  });

  it("o resultado no 2º quadro (~3 s, o keyframe seguinte no X) também corta: a abertura era introdução", () => {
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 3.003, quadroDoResultado: 1 }), CLIPE)).startAt).toBe(3.003);
  });

  it("fala só fora do instante (antes e depois): começa no resultado", () => {
    const trechos: SpeechSegment[] = [
      { start: 1, end: 5 },
      { start: 10, end: 14 },
    ];
    expect(corta(decidirAbertura(pedido({ trechosDoDetector: trechos }), CLIPE)).startAt).toBe(8.571);
  });

  it("a fala termina exatamente no instante: começa no resultado (a frase já acabou)", () => {
    const d = corta(decidirAbertura(pedido({ trechosDoDetector: [{ start: 5, end: 8.571 }] }), CLIPE));
    expect(d.startAt).toBe(8.571);
  });

  it("no meio de uma fala que começou 1 s antes: recua para o começo dela, com 0,2 s de folga", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 7.6, end: 12 }] }), CLIPE)
    );
    expect(d.startAt).toBe(7.4);
    expect(d.recuo).toBe(1.2);
    expect(d.motivo).toBe(
      "o reel começa aos 7,4 s do clipe, 1,2 s antes do resultado (aos 8,6 s), no início da fala"
    );
  });

  it("fala que começou EXATAMENTE 1,5 s antes: corta, e o recuo total não passa de 1,5 s (a folga encolhe)", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 7.1, end: 12 }] }), CLIPE)
    );
    expect(d.startAt).toBe(7.1);
    expect(d.recuo).toBe(ABERTURA_RECUO_MAXIMO);
  });

  it("fala que começou 1,4 s antes: o início fica entre o começo da fala e a folga inteira", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 7.2, end: 12 }] }), CLIPE)
    );
    expect(d.startAt).toBe(7.1);
    expect(d.startAt).toBeLessThanOrEqual(7.2);
    expect(d.startAt).toBeGreaterThanOrEqual(7.2 - ABERTURA_FOLGA_DA_FALA);
  });

  it("a fala começa logo DEPOIS do instante (dentro da folga): o início recua para a folga, sem comer a 1ª sílaba", () => {
    const d = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 8.7, end: 12 }] }), CLIPE)
    );
    expect(d.startAt).toBe(8.5);
    expect(d.recuo).toBe(0.1);
  });

  it("trechos que quase se tocam contam como uma fala só (a folga nunca cai dentro de outra fala)", () => {
    // Separados, o instante 7,5 cairia no 2º trecho (começou 0,4 s antes) e o
    // início em 6,9 — no meio do 1º. Juntos, a fala começou 1,5 s antes.
    const d = corta(
      decidirAbertura(
        pedido({
          resultadoEmSegundos: 7.5,
          trechosDoDetector: [
            { start: 6, end: 7 },
            { start: 7.1, end: 9 },
          ],
        }),
        CLIPE
      )
    );
    expect(d.startAt).toBe(6);
  });

  it("trechos fora de ordem e inválidos não atrapalham", () => {
    const d = corta(
      decidirAbertura(
        pedido({
          resultadoEmSegundos: 8.6,
          trechosDoDetector: [
            { start: 20, end: 25 },
            { start: Number.NaN, end: 9 },
            { start: 9, end: 8 },
            { start: 7.6, end: 12 },
          ],
        }),
        CLIPE
      )
    );
    expect(d.startAt).toBe(7.4);
  });

  it("o quadro no limite dos 40% ainda corta", () => {
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 24, quadroDoResultado: 3 }), CLIPE)).startAt).toBe(24);
  });

  it("clipe acima do teto: os 40% contam sobre o trecho que vira reel (o teto)", () => {
    const longo = { ...CLIPE, duracaoDaFonte: 400 };
    expect(corta(decidirAbertura(pedido({ resultadoEmSegundos: 120 }), longo)).startAt).toBe(120);
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 121 }), longo));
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

  it("resultado depois dos primeiros 40% do vídeo", () => {
    expect(ABERTURA_FRACAO_MAXIMA).toBe(0.4);
    expect(naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 24.1, quadroDoResultado: 3 }), CLIPE))).toBe(
      "o resultado aparece aos 24,1 s, depois dos primeiros 40% do vídeo (até 24,0 s)"
    );
  });

  it("sem a medida do detector de fala", () => {
    expect(naoCorta(decidirAbertura(pedido({ trechosDoDetector: null }), CLIPE))).toBe(
      "sem a medida do detector de fala não dá para saber se o corte partiria uma frase"
    );
  });

  it("pedido incompleto vindo de JavaScript (harness): não corta e não quebra", () => {
    const semTrechos = { resultadoEmSegundos: 8.6, quadroDoResultado: 2 } as unknown as PedidoDeAbertura;
    expect(naoCorta(decidirAbertura(semTrechos, CLIPE))).toContain("sem a medida do detector de fala");
    const semQuadro = { resultadoEmSegundos: 8.6, trechosDoDetector: [] } as unknown as PedidoDeAbertura;
    expect(naoCorta(decidirAbertura(semQuadro, CLIPE))).toBe(
      "a conferência visual não apontou o quadro do resultado"
    );
  });

  it("no meio de uma fala que começou mais de 1,5 s antes: a frase ficaria pela metade", () => {
    const motivo = naoCorta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 7.09, end: 12 }] }), CLIPE)
    );
    expect(motivo).toBe(
      "o resultado (aos 8,6 s) cai no meio de uma fala que começou 1,51 s antes — o recuo máximo é de 1,5 s e o corte deixaria a frase pela metade"
    );
    naoCorta(decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 2, end: 30 }] }), CLIPE));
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
    [60, 8.571],
    [40, 3.003],
    [16, 5],
    [173, 60],
    [299.5, 100],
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
    const d = corta(decidirAbertura(pedido({ resultadoEmSegundos: 30 }), { ...CLIPE, duracaoDaFonte: 400 }));
    expect(duracaoDoReel(reel(400))).toBe(300);
    expect(duracaoDoReel(reel(400, d))).toBe(270);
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
    }
  });

  it("capa: logo depois do resultado, que agora abre o reel; sem corte, a de sempre", () => {
    expect(CAPA_DEPOIS_DO_RESULTADO).toBe(0.6);
    const semRecuo = corta(decidirAbertura(pedido(), CLIPE));
    expect(capaDaAbertura(semRecuo)).toBe(0.6);
    const comRecuo = corta(
      decidirAbertura(pedido({ resultadoEmSegundos: 8.6, trechosDoDetector: [{ start: 7.6, end: 12 }] }), CLIPE)
    );
    expect(capaDaAbertura(comRecuo)).toBe(1.8);
    expect(capaDaAbertura(undefined)).toBeUndefined();
    expect(capaDaAbertura(null)).toBeUndefined();
    expect(capaDaAbertura({ corta: false, motivo: "x" })).toBeUndefined();
  });

  it("log: uma linha que diz o que aconteceu", () => {
    expect(formatarAbertura(corta(decidirAbertura(pedido(), CLIPE)))).toBe(
      "fase 14 (3c): abertura no resultado — o reel começa aos 8,6 s do clipe, no resultado"
    );
    expect(formatarAbertura({ corta: false, motivo: "o resultado já está na abertura do vídeo" })).toBe(
      "fase 14 (3c): abertura de sempre — o resultado já está na abertura do vídeo"
    );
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
