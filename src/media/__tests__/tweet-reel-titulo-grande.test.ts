// src/media/__tests__/tweet-reel-titulo-grande.test.ts
//
// Fase 14 (3b) — o TÍTULO GRANDE da geometria v2: a saída do generate_image.py
// (lerOverlayDoTitulo) e a geometria refeita com a base real do título
// (geometriaComTituloBase).
//
// Regra travada:
//   • v1 e o caminho do 3a: a saída é o base64 de sempre, sem base;
//   • título grande: JSON { png, title_bottom } — a base volta para a geometria;
//     saída em base64 puro (script antigo) ainda serve, sem base; JSON
//     ilegível lança; saída vazia lança com a mensagem de sempre;
//   • com a base real, o vídeo sobe (nunca encosta na tinta: 16 px de respiro
//     a partir da base arredondada para o par de cima), e legenda, card final e
//     Story continuam dentro da área segura, sem cruzar o vídeo na fonte
//     horizontal; sem geometria (v1) ou sem base, nada muda.
import { describe, it, expect } from "vitest";
import { lerOverlayDoTitulo } from "../tweet-reel-overlay.js";
import {
  AREA_SEGURA,
  CANVAS_ALTURA,
  CANVAS_LARGURA,
  RESPIRO_TITULO_VIDEO,
  TITULO_BASE_V2,
  computeLayoutV2,
  geometriaComTituloBase,
  telaDaLegendaV2,
} from "../tweet-reel-layout.js";

const PNG = Buffer.from("png-do-overlay");
const B64 = PNG.toString("base64");

describe("fase 14 (3b) — lerOverlayDoTitulo", () => {
  it("v1 e o caminho do 3a: o base64 de sempre (com espaços e quebra de linha em volta), sem base", () => {
    expect(lerOverlayDoTitulo(`  ${B64}\n`, "", false)).toEqual({ png: PNG, tituloBase: null });
  });

  it("v1 que por acaso começa com '{' continua base64 (o JSON só vale no título grande)", () => {
    const r = lerOverlayDoTitulo(`{"png":"${B64}","title_bottom":500}`, "", false);
    expect(r.tituloBase).toBeNull();
  });

  it("saída vazia lança com a mensagem de sempre (o candidato vira 'failed')", () => {
    expect(() => lerOverlayDoTitulo("  \n", "Pillow ausente", false)).toThrow(
      "overlay do tweet retornou stdout vazio. stderr: Pillow ausente"
    );
    expect(() => lerOverlayDoTitulo("", "x", true)).toThrow("overlay do tweet retornou stdout vazio. stderr: x");
    expect(() =>
      lerOverlayDoTitulo(undefined as unknown as string, "x", true)
    ).toThrow("overlay do tweet retornou stdout vazio");
  });

  it("título grande: o PNG e a base do bloco do título", () => {
    expect(lerOverlayDoTitulo(JSON.stringify({ png: B64, title_bottom: 506 }) + "\n", "", true)).toEqual({
      png: PNG,
      tituloBase: 506,
    });
  });

  it("título grande sem base legível: o PNG, e a geometria fica a calculada antes", () => {
    for (const base of [undefined, null, "x", 0, -3, Number.NaN]) {
      expect(lerOverlayDoTitulo(JSON.stringify({ png: B64, title_bottom: base }), "", true)).toEqual({
        png: PNG,
        tituloBase: null,
      });
    }
  });

  it("título grande com a saída do script antigo (base64 puro): o PNG, sem base", () => {
    expect(lerOverlayDoTitulo(B64, "", true)).toEqual({ png: PNG, tituloBase: null });
  });

  it("título grande com JSON ilegível ou sem PNG: lança", () => {
    expect(() => lerOverlayDoTitulo("{png", "erro", true)).toThrow(
      "overlay do tweet (título grande) com saída ilegível. stderr: erro"
    );
    expect(() => lerOverlayDoTitulo(JSON.stringify({ title_bottom: 500 }), "", true)).toThrow(
      "saída ilegível"
    );
    expect(() => lerOverlayDoTitulo(JSON.stringify({ png: "", title_bottom: 500 }), "", true)).toThrow(
      "saída ilegível"
    );
  });
});

const PROPORCOES = [
  ["16:9", 1920, 1080],
  ["3692x2160", 3692, 2160],
  ["2,39:1", 1920, 804],
  ["16:10", 1440, 900],
  ["3:2", 1080, 720],
  ["5:4", 1350, 1080],
  ["1:1", 1080, 1080],
  ["4:5", 1080, 1350],
  ["9:16", 1080, 1920],
] as const;
/** Bases reais do overlay v2 (conferência visual de 02/12/2026) e as bordas. */
const BASES = [230, 400, 505, 506, 524, 560, 591, 611, 612] as const;
const par = (n: number) => Number.isInteger(n) && n % 2 === 0;

describe("fase 14 (3b) — geometriaComTituloBase", () => {
  it("sem geometria (v1) ou sem base: a geometria recebida volta como está", () => {
    const g = computeLayoutV2({ largura: 1920, altura: 1080 });
    expect(geometriaComTituloBase(null, 506)).toBeNull();
    expect(geometriaComTituloBase(null, null)).toBeNull();
    expect(geometriaComTituloBase(g, null)).toBe(g);
    expect(geometriaComTituloBase(g, undefined)).toBe(g);
    expect(geometriaComTituloBase(g, Number.NaN)).toBe(g);
  });

  it("16:9 com o título de 2 linhas (base 506): vídeo e legenda sobem 54 px, legenda abaixo do vídeo", () => {
    const g = geometriaComTituloBase(computeLayoutV2({ largura: 1920, altura: 1080 }), 506)!;
    expect(g.titulo.base).toBe(506);
    expect(g.video).toEqual({ x: 0, y: 574, largura: 1080, altura: 608 });
    expect(g.legenda).toMatchObject({ modo: "abaixo", topo: 1190, base: 1386 });
    expect(g).toEqual(computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 506 }));
  });

  it("base ímpar sobe para o par de cima (a tinta nunca fica a menos de 16 px do vídeo)", () => {
    const g = geometriaComTituloBase(computeLayoutV2({ largura: 1080, altura: 1080 }), 505)!;
    expect(g.titulo.base).toBe(506);
    expect(g.video.y).toBe(506 + RESPIRO_TITULO_VIDEO);
  });

  it("base acima do máximo fica no máximo (612): a geometria do 3a", () => {
    const g0 = computeLayoutV2({ largura: 1920, altura: 1080 });
    expect(geometriaComTituloBase(g0, 700)).toEqual(g0);
    expect(geometriaComTituloBase(g0, 612)).toEqual(g0);
  });

  it("título curto deixa a 3:2 com a legenda abaixo do vídeo (antes, sobre ele)", () => {
    const g0 = computeLayoutV2({ largura: 1080, altura: 720 });
    expect(g0.legenda.modo).toBe("sobre");
    expect(geometriaComTituloBase(g0, 400)!.legenda.modo).toBe("abaixo");
  });

  describe.each(PROPORCOES)("fonte %s", (_nome, largura, altura) => {
    const g0 = computeLayoutV2({ largura, altura });
    it.each(BASES)("base %s: tudo par, dentro da área segura e sem cruzar o vídeo", (base) => {
      const g = geometriaComTituloBase(g0, base)!;
      // a fonte não muda; o título termina na base pedida (par de cima)
      expect(g.fonte).toEqual(g0.fonte);
      expect(g.titulo.base).toBe(Math.min(TITULO_BASE_V2, 2 * Math.ceil(base / 2)));
      for (const n of [g.video.x, g.video.y, g.video.largura, g.video.altura, g.legenda.topo, g.legenda.base]) {
        expect(par(n)).toBe(true);
      }
      // o vídeo nunca encosta na tinta do título e nunca desce mais que no 3a
      expect(g.video.y).toBeGreaterThanOrEqual(base + RESPIRO_TITULO_VIDEO);
      expect(g.video.y).toBeLessThanOrEqual(g0.video.y);
      expect(g.video.x + g.video.largura).toBeLessThanOrEqual(CANVAS_LARGURA);
      expect(g.video.y + g.video.altura).toBeLessThanOrEqual(CANVAS_ALTURA);
      // o vídeo só encolhe quando a legenda sai de cima dele e vai para baixo
      // (3:2 e 16:10 com o título curto) — e no máximo os 5% da régua do 3a
      if (g.legenda.modo === g0.legenda.modo) {
        expect(g.video.largura).toBeGreaterThanOrEqual(g0.video.largura);
      } else {
        expect([g0.legenda.modo, g.legenda.modo]).toEqual(["sobre", "abaixo"]);
        expect(g.video.largura).toBeGreaterThanOrEqual(CANVAS_LARGURA * 0.95);
      }
      // legenda dentro da área segura; na fonte horizontal, abaixo do vídeo
      expect(g.legenda.base).toBeLessThanOrEqual(AREA_SEGURA.base);
      expect(g.legenda.topo).toBeGreaterThan(g.titulo.base);
      if (g.legenda.modo === "abaixo") {
        expect(g.legenda.topo).toBeGreaterThanOrEqual(g.video.y + g.video.altura);
      }
      const tela = telaDaLegendaV2(["Hoje ele já dobra roupa,", "separa peças e arruma"], g.legenda);
      for (const l of tela.linhas) {
        expect(l.caixa.y0).toBeGreaterThan(g.titulo.base);
        expect(l.caixa.y1).toBeLessThanOrEqual(AREA_SEGURA.base);
        expect(l.caixa.x1).toBeLessThanOrEqual(AREA_SEGURA.direita);
      }
      // card final e Story na faixa livre entre o título e a legenda
      expect(g.cardFinal.centroY - 141).toBeGreaterThanOrEqual(g.titulo.base + 16);
      expect(g.cardFinal.centroY + 141).toBeLessThanOrEqual(g.legenda.topo - 16);
      expect(g.story.topo).toBeGreaterThanOrEqual(g.titulo.base + 16);
      expect(g.story.topo + g.story.altura).toBeLessThanOrEqual(g.legenda.topo - 16);
    });
  });
});
