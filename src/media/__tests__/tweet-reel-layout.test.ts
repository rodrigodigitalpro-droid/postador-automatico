// src/media/__tests__/tweet-reel-layout.test.ts
//
// Fase 14 (3a) — a GEOMETRIA v2 do tweet-reel (src/media/tweet-reel-layout.ts).
//
// O pedido do dono: "as legendas devem ficar na parte inferior da tela e bem
// visíveis pra não atrapalhar o vídeo e o entendimento". O que este arquivo
// trava, para as seis proporções que a especificação pede (16:9, 3:2, 5:4, 1:1,
// 4:5 e 9:16) e mais algumas de borda:
//   • fonte horizontal: a faixa da legenda fica ABAIXO do vídeo, sem cruzá-lo,
//     e acima de y=1440; nas outras, na base da área segura, sobre o vídeo;
//   • nenhum texto (título, legenda, card final, CTA do Story) fora da área
//     segura do Instagram — topo 230, base 1440, direita 850 —, medido pela
//     largura REAL da fonte (avanços da Inter), não por palpite;
//   • dimensões pares (o yuv420p do ffmpeg exige) e proporção do clipe mantida;
//   • a flag TWEET_REEL_LAYOUT (default v1) e o escopo do dono: sem os dois, a
//     geometria nem sonda o clipe.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  AREA_SEGURA,
  CANVAS_ALTURA,
  CANVAS_LARGURA,
  LEGENDA_V2_FONTE,
  LEGENDA_V2_MAX_CHARS,
  LEGENDA_V2_MAX_LINHAS,
  TITULO_BASE_V2,
  alturaDaFaixa,
  computeLayoutV2,
  fonteQueCabe,
  geometriaDoTweetReel,
  larguraDoTexto,
  passoDaLinha,
  telaDaLegendaV2,
  tweetReelLayout,
  type LayoutV2,
} from "../tweet-reel-layout.js";
import { splitSubtitleScreens } from "../tweet-reel-subtitles.js";
import type { MediaProbe } from "../media-probe.js";

const ENV_ORIGINAL = { ...process.env };
afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  vi.restoreAllMocks();
});

/** As proporções da especificação, nos tamanhos em que o X as entrega. */
const PROPORCOES = [
  ["16:9", 1920, 1080],
  ["3:2", 1080, 720],
  ["5:4", 1350, 1080],
  ["1:1", 1080, 1080],
  ["4:5", 1080, 1350],
  ["9:16", 1080, 1920],
] as const;

/** Bordas: 16:9 em tamanho torto, 16:10 de gravação de tela, cinema e paisagens raras. */
const BORDAS = [
  ["848x480 (16:9 arredondado)", 848, 480],
  ["1280x720", 1280, 720],
  ["3692x2160 (4K do X, 1,709:1)", 3692, 2160],
  ["1846x1080 (o mesmo clipe em 1080p)", 1846, 1080],
  ["16:10", 1440, 900],
  ["4:3", 1440, 1080],
  ["2,39:1", 1920, 804],
  ["2:1", 1600, 800],
  ["480x270 (pequeno)", 480, 270],
  ["9:16 pequeno", 360, 640],
] as const;

const TODAS = [...PROPORCOES, ...BORDAS];

/** Telas que o detector de bordas precisa: comuns, largas, desconhecidas. */
const TELAS: string[][] = [
  ["Olá"],
  ["Uma linha só"],
  ["Hoje ele já dobra roupa,", "separa peças e arruma"],
  ["QUANDO O MODELO GANHOU A", "MEDALHA DE OURO NA PROVA"],
  ["W".repeat(24), "M".repeat(24)],
  ["—".repeat(24), "%".repeat(24)],
  ["😀".repeat(24)],
  ...splitSubtitleScreens(
    "Hoje ele já dobra roupa, separa peças e arruma uma bancada inteira, e cada demonstração nova deixa o modelo um pouco melhor na próxima tarefa.",
    LEGENDA_V2_MAX_CHARS
  ),
];

const par = (n: number) => Number.isInteger(n) && n % 2 === 0;

describe("fase 14 (3a) — flag TWEET_REEL_LAYOUT", () => {
  it("default v1 (o vídeo de hoje); v2 liga; valor desconhecido cai no v1 com aviso", () => {
    delete process.env.TWEET_REEL_LAYOUT;
    expect(tweetReelLayout()).toBe("v1");
    process.env.TWEET_REEL_LAYOUT = "v2";
    expect(tweetReelLayout()).toBe("v2");
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.TWEET_REEL_LAYOUT = "v3";
    expect(tweetReelLayout()).toBe("v1");
    expect(aviso).toHaveBeenCalledTimes(1);
  });
});

describe("fase 14 (3a) — a tabela das seis proporções", () => {
  // A geometria travada em números: título, vídeo e faixa da legenda.
  it.each([
    ["16:9", 1920, 1080, { x: 0, y: 628, largura: 1080, altura: 608 }, "abaixo", 1244, 1440],
    ["3:2", 1080, 720, { x: 0, y: 628, largura: 1080, altura: 720 }, "sobre", 1244, 1440],
    ["5:4", 1350, 1080, { x: 0, y: 628, largura: 1080, altura: 864 }, "sobre", 1244, 1440],
    ["1:1", 1080, 1080, { x: 0, y: 628, largura: 1080, altura: 1080 }, "sobre", 1244, 1440],
    ["4:5", 1080, 1350, { x: 24, y: 628, largura: 1034, altura: 1292 }, "sobre", 1244, 1440],
    ["9:16", 1080, 1920, { x: 178, y: 628, largura: 726, altura: 1292 }, "sobre", 1244, 1440],
  ] as const)("%s", (_nome, largura, altura, video, modo, topo, base) => {
    const g = computeLayoutV2({ largura, altura });
    expect(g.titulo).toEqual({ topo: 230, base: 612, esquerda: 60, direita: 850 });
    expect(g.video).toEqual(video);
    expect(g.legenda).toMatchObject({ modo, topo, base, esquerda: 60, direita: 850 });
    expect(g.legenda).toMatchObject({ fontSize: 58, maxChars: 24, maxLinhas: 2 });
  });

  it("a faixa de 2 linhas de 58 px tem 196 px: com 16:9 na largura toda, o bloco é exato", () => {
    expect(alturaDaFaixa()).toBe(196);
    expect(passoDaLinha(LEGENDA_V2_FONTE)).toBe(98);
    // título (612) + respiro (16) + vídeo (608) + respiro (8) + faixa (196) = 1440
    expect(TITULO_BASE_V2 + 16 + 608 + 8 + alturaDaFaixa()).toBe(AREA_SEGURA.base);
  });
});

describe.each(TODAS)("fase 14 (3a) — geometria v2, fonte %s", (_nome, largura, altura) => {
  const g = computeLayoutV2({ largura, altura });

  it("dimensões e posições pares", () => {
    for (const n of [g.video.x, g.video.y, g.video.largura, g.video.altura]) expect(par(n)).toBe(true);
    for (const n of [g.titulo.topo, g.titulo.base, g.legenda.topo, g.legenda.base]) expect(par(n)).toBe(true);
    for (const n of [g.cardFinal.centroY, g.story.topo, g.story.altura]) expect(par(n)).toBe(true);
  });

  it("o vídeo inteiro no canvas, com a proporção do clipe, logo abaixo do título", () => {
    expect(g.video.x).toBeGreaterThanOrEqual(0);
    expect(g.video.y).toBeGreaterThanOrEqual(0);
    expect(g.video.x + g.video.largura).toBeLessThanOrEqual(CANVAS_LARGURA);
    expect(g.video.y + g.video.altura).toBeLessThanOrEqual(CANVAS_ALTURA);
    const razao = g.video.largura / g.video.altura;
    expect(Math.abs(razao - largura / altura) / (largura / altura)).toBeLessThan(0.01);
    expect(g.video.y).toBeGreaterThanOrEqual(g.titulo.base + 16);
  });

  it("o vídeo ocupa a largura toda, ou toda a altura que lhe cabe", () => {
    const alturaQueCabe =
      g.legenda.modo === "abaixo"
        ? g.legenda.topo - 8 - g.video.y
        : CANVAS_ALTURA - g.video.y;
    expect(
      g.video.largura >= CANVAS_LARGURA - 2 || g.video.altura >= alturaQueCabe - 2
    ).toBe(true);
  });

  it("título e faixa da legenda dentro da área segura, sem se tocar", () => {
    expect(g.titulo.topo).toBeGreaterThanOrEqual(AREA_SEGURA.topo);
    expect(g.titulo.base).toBeLessThanOrEqual(TITULO_BASE_V2);
    expect(g.titulo.direita).toBeLessThanOrEqual(AREA_SEGURA.direita);
    expect(g.legenda.topo).toBeGreaterThan(g.titulo.base);
    expect(g.legenda.base).toBeLessThanOrEqual(AREA_SEGURA.base);
    expect(g.legenda.esquerda).toBeGreaterThanOrEqual(AREA_SEGURA.esquerda);
    expect(g.legenda.direita).toBeLessThanOrEqual(AREA_SEGURA.direita);
  });

  it("fonte horizontal: a legenda ABAIXO do vídeo, sem cruzá-lo; as outras, na base da área segura", () => {
    if (largura / altura >= 16 / 9 - 0.02) {
      expect(g.legenda.modo).toBe("abaixo");
    }
    if (g.legenda.modo === "abaixo") {
      expect(g.legenda.topo).toBeGreaterThanOrEqual(g.video.y + g.video.altura);
      expect(g.legenda.ancora).toBe("topo");
    } else {
      expect(largura / altura).toBeLessThan(16 / 9);
      expect(g.legenda.base).toBe(AREA_SEGURA.base);
      expect(g.legenda.ancora).toBe("base");
    }
  });

  it.each(TELAS.map((t) => [t.join(" / ").slice(0, 40), t] as const))(
    "toda linha de legenda dentro da área segura (%s)",
    (_rotulo, linhas) => {
      const tela = telaDaLegendaV2(linhas, g.legenda);
      for (const l of tela.linhas) {
        expect(l.caixa.x0).toBeGreaterThanOrEqual(AREA_SEGURA.esquerda);
        expect(l.caixa.x1).toBeLessThanOrEqual(AREA_SEGURA.direita);
        expect(l.caixa.y0).toBeGreaterThanOrEqual(g.legenda.topo);
        expect(l.caixa.y1).toBeLessThanOrEqual(AREA_SEGURA.base);
        expect(l.caixa.y0).toBeGreaterThan(g.titulo.base);
        if (g.legenda.modo === "abaixo") {
          expect(l.caixa.y0).toBeGreaterThanOrEqual(g.video.y + g.video.altura);
        }
      }
    }
  );

  it("card final: no meio da faixa livre entre título e legenda", () => {
    expect(g.cardFinal.centroY - 141).toBeGreaterThanOrEqual(g.titulo.base + 16);
    expect(g.cardFinal.centroY + 141).toBeLessThanOrEqual(g.legenda.topo - 16);
    expect(g.cardFinal.esquerda).toBe(AREA_SEGURA.esquerda);
    expect(g.cardFinal.direita).toBe(AREA_SEGURA.direita);
  });

  it("Story: faixa de 400 px entre título e legenda, dentro da área que a UI do Story não cobre", () => {
    expect(g.story.altura).toBe(400);
    expect(g.story.topo).toBeGreaterThanOrEqual(g.titulo.base + 16);
    expect(g.story.topo + g.story.altura).toBeLessThanOrEqual(g.legenda.topo - 16);
    expect(g.story.topo).toBeGreaterThan(250);
    expect(g.story.topo + g.story.altura).toBeLessThan(CANVAS_ALTURA - 250);
  });
});

describe("fase 14 (3a) — bordas da decisão abaixo/sobre", () => {
  it("16:9 arredondado (848x480 → 611 px) ainda fica com a legenda abaixo: o vídeo perde 6 px de largura", () => {
    const g = computeLayoutV2({ largura: 848, altura: 480 });
    expect(g.legenda.modo).toBe("abaixo");
    expect(g.video).toEqual({ x: 4, y: 628, largura: 1074, altura: 608 });
  });

  it("4K do X (3692x2160, 3,9% mais alto que a faixa) e o 1080p dele: legenda abaixo do vídeo, que perde 40 px de largura", () => {
    // Revisão do 3a: com a tolerância de 3%, este clipe (real, do banco) caía no
    // "sobre" — o vídeo ia até y=1260 e a caixa da 1ª linha, a partir de
    // y≈1244, tapava a borda de baixo dele.
    for (const [largura, altura] of [
      [3692, 2160],
      [1846, 1080],
    ] as const) {
      const g = computeLayoutV2({ largura, altura });
      expect(g.legenda.modo).toBe("abaixo");
      expect(g.video).toEqual({ x: 20, y: 628, largura: 1040, altura: 608 });
      expect(g.legenda).toMatchObject({ topo: 1244, base: 1440 });
    }
  });

  it("de 16:9 a 1,70:1, a legenda fica abaixo do vídeo, que perde no máximo 5% da largura", () => {
    for (let altura = 1080; altura <= 1129; altura++) {
      const g = computeLayoutV2({ largura: 1920, altura });
      expect(g.legenda.modo).toBe("abaixo");
      expect(g.legenda.topo).toBeGreaterThanOrEqual(g.video.y + g.video.altura);
      expect(g.video.largura).toBeGreaterThanOrEqual(CANVAS_LARGURA * 0.95);
    }
  });

  it("16:10 (gravação de tela) passa da tolerância: legenda sobre o vídeo, que fica na largura toda", () => {
    const g = computeLayoutV2({ largura: 1440, altura: 900 });
    expect(g.legenda.modo).toBe("sobre");
    expect(g.video.largura).toBe(1080);
  });

  it("cinema (2,39:1): sobra espaço — vídeo, respiro e faixa centrados entre o título e y=1440", () => {
    const g = computeLayoutV2({ largura: 1920, altura: 804 });
    expect(g.legenda.modo).toBe("abaixo");
    const acima = g.video.y - (g.titulo.base + 16);
    const abaixo = AREA_SEGURA.base - g.legenda.base;
    expect(Math.abs(acima - abaixo)).toBeLessThanOrEqual(2);
  });

  it("título mais curto (item 3b): o vídeo sobe junto; acima do máximo, fica no máximo", () => {
    const curto = computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 500 });
    expect(curto.titulo.base).toBe(500);
    expect(curto.video.y).toBeLessThan(628);
    expect(curto.legenda.topo).toBeGreaterThanOrEqual(curto.video.y + curto.video.altura);
    // com o título curto, a 3:2 passa a caber com a legenda abaixo
    expect(computeLayoutV2({ largura: 1080, altura: 720, tituloBase: 500 }).legenda.modo).toBe("abaixo");
    expect(computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 900 }).titulo.base).toBe(612);
    expect(computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 100 }).titulo.base).toBe(230);
    expect(computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: Number.NaN }).titulo.base).toBe(612);
  });

  it.each([
    [0, 1080],
    [1920, 0],
    [Number.NaN, 1080],
    [1920, Number.POSITIVE_INFINITY],
    [-1920, 1080],
  ])("tamanho inválido (%s x %s) → erro (quem chama devolve a geometria v1)", (largura, altura) => {
    expect(() => computeLayoutV2({ largura, altura })).toThrow(RangeError);
  });
});

describe("fase 14 (3a) — medida do texto (avanços da Inter, instância padrão)", () => {
  it("bate com a soma dos avanços medidos, mais meio pixel por glifo", () => {
    // "Hoje ele já dobra roupa," = 24 glifos; soma dos avanços (hmtx da Inter,
    // conferida com o Pillow) = 23.135 unidades de 1/2048 em
    expect(larguraDoTexto("Hoje ele já dobra roupa,", 58)).toBe(Math.ceil((23135 * 58) / 2048 + 12));
    expect(larguraDoTexto("Hoje ele já dobra roupa,", 58)).toBe(668);
    // avanços conhecidos: "i" 496, "W" 2018, "M" 1850, espaço 576, "—" 2048
    expect(larguraDoTexto("i", 2048)).toBe(497);
    expect(larguraDoTexto("W M—", 2048)).toBe(2018 + 576 + 1850 + 2048 + 2);
    expect(larguraDoTexto("", 58)).toBe(0);
  });

  it("a medida nunca fica abaixo do que o ffmpeg 5.1 desenha (avanço de cada glifo arredondado)", () => {
    // Num glifo só, a 2048 px a medida é o avanço + 1 (meio pixel arredondado para cima).
    const avanco = (ch: string) => larguraDoTexto(ch, 2048) - 1;
    for (const texto of ["Hoje ele já dobra roupa,", "QUANDO O MODELO GANHOU A", "iiiiiiiiiiii", "W".repeat(24)]) {
      for (const f of [20, 44, 46, 58]) {
        const desenhada = [...texto].reduce((n, ch) => n + Math.round((avanco(ch) * f) / 2048), 0);
        expect(larguraDoTexto(texto, f)).toBeGreaterThanOrEqual(desenhada);
      }
    }
  });

  it("acento composto (NFD) mede como o precomposto; caractere fora da fonte mede largo", () => {
    expect(larguraDoTexto("ação", 58)).toBe(larguraDoTexto("ação", 58));
    expect(larguraDoTexto("😀", 58)).toBeGreaterThan(larguraDoTexto("W", 58));
  });

  it("24 caracteres de português cabem em 58 px; caixa alta larga encolhe até caber", () => {
    const util = AREA_SEGURA.direita - AREA_SEGURA.esquerda - 2 * 14;
    expect(fonteQueCabe(["Hoje ele já dobra roupa,"], 58, util)).toBe(58);
    const alta = fonteQueCabe(["QUANDO O MODELO GANHOU A"], 58, util);
    expect(alta).toBeLessThan(58);
    expect(alta).toBeGreaterThanOrEqual(44);
    expect(larguraDoTexto("QUANDO O MODELO GANHOU A", alta)).toBeLessThanOrEqual(util);
    expect(larguraDoTexto("QUANDO O MODELO GANHOU A", alta + 1)).toBeGreaterThan(util);
  });
});

describe("fase 14 (3a) — linhas de uma tela", () => {
  const horizontal = computeLayoutV2({ largura: 1920, altura: 1080 });
  const vertical = computeLayoutV2({ largura: 1080, altura: 1920 });

  it("linha de base fixa: duas linhas a um passo exato, caixas encostadas e sem sobrepor", () => {
    const t = telaDaLegendaV2(["Hoje ele já dobra roupa,", "separa peças e arruma"], horizontal.legenda);
    expect(t.fontSize).toBe(58);
    expect(t.linhas.map((l) => l.linhaDeBase)).toEqual([1314, 1412]);
    expect(t.linhas[0].caixa.y1).toBe(t.linhas[1].caixa.y0);
    expect(t.linhas[1].caixa.y1).toBe(1440);
  });

  it("tela de 1 linha: colada no vídeo ('abaixo') ou na base da área segura ('sobre')", () => {
    expect(telaDaLegendaV2(["Olá"], horizontal.legenda).linhas[0].linhaDeBase).toBe(1314);
    expect(telaDaLegendaV2(["Olá"], vertical.legenda).linhas[0].linhaDeBase).toBe(1412);
  });

  it("a mesma linha cai no mesmo lugar em qualquer tela (a v1 subia ou descia conforme as letras)", () => {
    const a = telaDaLegendaV2(["nova era"], horizontal.legenda).linhas[0].linhaDeBase;
    const b = telaDaLegendaV2(["Água Ótima jy"], horizontal.legenda).linhas[0].linhaDeBase;
    expect(a).toBe(b);
  });

  it("centralizada na largura útil (de 60 a 850), não no canvas inteiro", () => {
    const [l] = telaDaLegendaV2(["Olá"], horizontal.legenda).linhas;
    expect((l.caixa.x0 + l.caixa.x1) / 2).toBeCloseTo((AREA_SEGURA.esquerda + AREA_SEGURA.direita) / 2, 0);
  });

  it("mais linhas que o previsto encostam na base: nunca passam de y=1440", () => {
    const t = telaDaLegendaV2(["um", "dois", "três"], horizontal.legenda);
    expect(t.linhas[2].caixa.y1).toBeLessThanOrEqual(AREA_SEGURA.base);
    expect(t.linhas[0].caixa.y0).toBeGreaterThan(AREA_SEGURA.topo);
  });

  it("o teto da geometria é o que a especificação pede: 24 caracteres e 2 linhas", () => {
    expect(LEGENDA_V2_MAX_CHARS).toBe(24);
    expect(LEGENDA_V2_MAX_LINHAS).toBe(2);
    expect(LEGENDA_V2_FONTE).toBe(58);
  });
});

describe("fase 14 (3a) — geometriaDoTweetReel (a montagem chama com o clipe baixado)", () => {
  const sonda = (p: Partial<MediaProbe>): MediaProbe => ({
    durationSeconds: 30,
    width: 1920,
    height: 1080,
    rotation: 0,
    audio: "sim",
    ...p,
  });

  it("flag no default (v1): null e a sonda nem roda", async () => {
    delete process.env.TWEET_REEL_LAYOUT;
    const sondar = vi.fn(async () => sonda({}));
    expect(await geometriaDoTweetReel("/tmp/c.mp4", { dono: true, sondar })).toBeNull();
    expect(sondar).not.toHaveBeenCalled();
  });

  it("v2 com conta de cliente: null e a sonda nem roda (cliente do SaaS não muda)", async () => {
    process.env.TWEET_REEL_LAYOUT = "v2";
    const sondar = vi.fn(async () => sonda({}));
    expect(await geometriaDoTweetReel("/tmp/c.mp4", { dono: false, sondar })).toBeNull();
    expect(sondar).not.toHaveBeenCalled();
  });

  it("v2 com a conta do dono: a geometria do tamanho EXIBIDO do clipe", async () => {
    process.env.TWEET_REEL_LAYOUT = "v2";
    vi.spyOn(console, "info").mockImplementation(() => {});
    const sondar = vi.fn(async () => sonda({}));
    const g = (await geometriaDoTweetReel("/tmp/c.mp4", { dono: true, sondar })) as LayoutV2;
    expect(sondar).toHaveBeenCalledWith("/tmp/c.mp4");
    expect(g).toEqual(computeLayoutV2({ largura: 1920, altura: 1080 }));
    // celular gravado de lado: 1920x1080 com rotação de 90° é um vídeo em pé
    const deitado = await geometriaDoTweetReel("/tmp/c.mp4", {
      dono: true,
      sondar: async () => sonda({ rotation: 90 }),
    });
    expect(deitado).toEqual(computeLayoutV2({ largura: 1080, altura: 1920 }));
  });

  it("v2 sem medida do clipe (sonda falhou ou lançou): null, com aviso — o reel sai no v1", async () => {
    process.env.TWEET_REEL_LAYOUT = "v2";
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await geometriaDoTweetReel("/tmp/c.mp4", {
        dono: true,
        sondar: async () => sonda({ width: null, height: null, audio: "erro" }),
      })
    ).toBeNull();
    expect(
      await geometriaDoTweetReel("/tmp/c.mp4", {
        dono: true,
        sondar: async () => {
          throw new Error("ffprobe sumiu");
        },
      })
    ).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(2);
    expect(String(aviso.mock.calls[1][0])).toContain("ffprobe sumiu");
  });
});
