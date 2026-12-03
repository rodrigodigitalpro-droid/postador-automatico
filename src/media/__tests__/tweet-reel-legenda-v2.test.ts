// src/media/__tests__/tweet-reel-legenda-v2.test.ts
//
// Fase 14 (3a) — os FILTROS do ffmpeg na geometria v2: a legenda (58 px, 24
// caracteres, caixa a 80%, linha de base fixa), o vídeo no retângulo da
// geometria, o card final e a faixa do Story — e, sem a geometria, os filtros
// de sempre. O teto de caracteres da geometria chega ao splitSubtitleScreens
// pelo segmentsToCues e pelo prepareTweetReelSubtitles.
import { describe, it, expect } from "vitest";
import {
  buildSubtitleDrawtext,
  prepareTweetReelSubtitles,
  segmentsToCues,
  splitSubtitleScreens,
  SUBTITLE_MAX_LINE_CHARS,
  type SubtitleCue,
} from "../tweet-reel-subtitles.js";
import { buildTweetReelArgs } from "../tweet-reel-builder.js";
import { buildEndCardDrawtext } from "../tweet-reel-end-card.js";
import { buildStoryFilter } from "../story-variant.js";
import {
  AREA_SEGURA,
  computeLayoutV2,
  larguraDoTexto,
  type LayoutV2,
} from "../tweet-reel-layout.js";

const FONTE = "fontfile='C\\:/fonts/Inter-Bold.ttf':";
const HORIZONTAL = computeLayoutV2({ largura: 1920, altura: 1080 });
const VERTICAL = computeLayoutV2({ largura: 1080, altura: 1920 });
const SEIS: Array<[string, LayoutV2]> = [
  ["16:9", HORIZONTAL],
  ["3:2", computeLayoutV2({ largura: 1080, altura: 720 })],
  ["5:4", computeLayoutV2({ largura: 1350, altura: 1080 })],
  ["1:1", computeLayoutV2({ largura: 1080, altura: 1080 })],
  ["4:5", computeLayoutV2({ largura: 1080, altura: 1350 })],
  ["9:16", VERTICAL],
];

/** Os drawtext de um filtro, um por linha de texto. */
const partes = (filtro: string) => filtro.split(/,(?=drawtext=)/);
const numero = (parte: string, chave: string) =>
  Number(parte.match(new RegExp(`${chave}=(\\d+)`))![1]);

describe("fase 14 (3a) — legenda v2 no drawtext", () => {
  const DUAS: SubtitleCue = {
    start: 1.23456,
    end: 3,
    lines: ["Atenção: 50% off, hoje", "it's d'água"],
  };

  it("o filtro de uma tela de 2 linhas, abaixo do vídeo 16:9", () => {
    expect(buildSubtitleDrawtext([DUAS], FONTE, HORIZONTAL.legenda)).toBe(
      "drawtext=fontfile='C\\:/fonts/Inter-Bold.ttf':text='Atenção\\: 50% off\\, hoje':expansion=none:" +
        "fontsize=58:fontcolor=white:box=1:boxcolor=black@0.80:boxborderw=14:" +
        "x='max(74\\,(910-text_w)/2)':y=1314-ascent:enable='between(t\\,1.235\\,3)'," +
        "drawtext=fontfile='C\\:/fonts/Inter-Bold.ttf':text='it’s d’água':expansion=none:" +
        "fontsize=58:fontcolor=white:box=1:boxcolor=black@0.80:boxborderw=14:" +
        "x='max(74\\,(910-text_w)/2)':y=1412-ascent:enable='between(t\\,1.235\\,3)'"
    );
  });

  it("tela de 1 linha: colada no vídeo na fonte horizontal, na base da área segura na vertical", () => {
    const uma: SubtitleCue = { start: 0, end: 1, lines: ["Olá"] };
    expect(buildSubtitleDrawtext([uma], FONTE, HORIZONTAL.legenda)).toContain("y=1314-ascent");
    expect(buildSubtitleDrawtext([uma], FONTE, VERTICAL.legenda)).toContain("y=1412-ascent");
  });

  it("linha larga demais (caixa alta) encolhe a fonte daquela tela até caber entre 60 e 850", () => {
    const larga: SubtitleCue = { start: 0, end: 1, lines: ["QUANDO O MODELO GANHOU A"] };
    const [p] = partes(buildSubtitleDrawtext([larga], FONTE, HORIZONTAL.legenda));
    const fs = numero(p, "fontsize");
    expect(fs).toBeLessThan(58);
    expect(larguraDoTexto("QUANDO O MODELO GANHOU A", fs) + 2 * 14).toBeLessThanOrEqual(
      AREA_SEGURA.direita - AREA_SEGURA.esquerda
    );
  });

  it("v2 é branco sobre caixa a 80% (a v1 continua a 62%)", () => {
    expect(buildSubtitleDrawtext([DUAS], FONTE, HORIZONTAL.legenda)).toContain("boxcolor=black@0.80");
    expect(buildSubtitleDrawtext([DUAS], FONTE)).toContain("boxcolor=black@0.62");
  });

  it("sem a geometria (null ou ausente) = o filtro de sempre; sem tela = vazio", () => {
    const v1 = buildSubtitleDrawtext([DUAS], FONTE);
    expect(buildSubtitleDrawtext([DUAS], FONTE, null)).toBe(v1);
    expect(buildSubtitleDrawtext([DUAS], FONTE, undefined)).toBe(v1);
    expect(v1).not.toContain("ascent");
    expect(buildSubtitleDrawtext([], FONTE, HORIZONTAL.legenda)).toBe("");
  });

  it.each(SEIS)("%s: as linhas posicionadas ficam dentro da faixa da legenda", (_n, g) => {
    const cues = segmentsToCues(
      [
        {
          start: 0,
          end: 14,
          text: "Hoje ele já dobra roupa, separa peças e arruma uma bancada inteira, e cada demonstração nova deixa o modelo um pouco melhor na próxima tarefa.",
        },
      ],
      300,
      g.legenda.maxChars
    );
    for (const p of partes(buildSubtitleDrawtext(cues, FONTE, g.legenda))) {
      const base = Number(p.match(/y=(\d+)-ascent/)![1]);
      const fs = numero(p, "fontsize");
      expect(base - Math.ceil(0.95 * fs) - 14).toBeGreaterThanOrEqual(g.legenda.topo);
      expect(base + Math.ceil(0.23 * fs) + 14).toBeLessThanOrEqual(AREA_SEGURA.base);
    }
  });
});

describe("fase 14 (3a) — o teto da geometria chega ao splitSubtitleScreens", () => {
  /** 120 caracteres: com 24 por linha, 3 telas (nota da especificação). */
  const CENTO_E_VINTE =
    "A demonstração mostra o robô dobrando roupa, separando peças e arrumando a bancada inteira sem a ajuda de ninguém, hoje.";

  it("segmentsToCues com 24: nenhuma linha passa de 24, telas de até 2 linhas, texto e tempo inteiros", () => {
    expect(CENTO_E_VINTE.length).toBe(120);
    const cues = segmentsToCues([{ start: 0, end: 9, text: CENTO_E_VINTE }], Number.POSITIVE_INFINITY, 24);
    expect(cues).toHaveLength(3);
    expect(cues.map((c) => c.lines)).toEqual(splitSubtitleScreens(CENTO_E_VINTE, 24));
    expect(cues.flatMap((c) => c.lines).join(" ")).toBe(CENTO_E_VINTE);
    for (const c of cues) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(24);
      // nenhuma tela pisca: cada uma fica perto de um terço dos 9 s
      expect(c.end - c.start).toBeGreaterThanOrEqual(2);
    }
    expect(cues[0].start).toBe(0);
    expect(cues[2].end).toBe(9);
  });

  it("sem o teto, o de sempre (34): a mesma fala em menos telas", () => {
    const v1 = segmentsToCues([{ start: 0, end: 9, text: CENTO_E_VINTE }]);
    expect(SUBTITLE_MAX_LINE_CHARS).toBe(34);
    expect(v1).toEqual(segmentsToCues([{ start: 0, end: 9, text: CENTO_E_VINTE }], Number.POSITIVE_INFINITY, 34));
    expect(v1).toHaveLength(2);
  });

  it("prepareTweetReelSubtitles: com maxLineChars as telas saem no teto da geometria; sem, as de sempre", async () => {
    const montar = (maxLineChars?: number) =>
      prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe-3a.mp4",
        maxSeconds: 300,
        jobId: "legenda-3a",
        ...(maxLineChars ? { maxLineChars } : {}),
        extrair: async () => Buffer.from("fLaC-falso"),
        detectar: async () => null,
        dormir: async () => {},
        transcrever: async () => ({
          kind: "legendas",
          segments: [{ start: 0, end: 9, text: CENTO_E_VINTE }],
        }),
      });
    const v2 = await montar(24);
    const v1 = await montar();
    expect(v2.kind).toBe("legendas");
    expect(v1.kind).toBe("legendas");
    if (v2.kind !== "legendas" || v1.kind !== "legendas") return;
    expect(v2.cues).toEqual(segmentsToCues([{ start: 0, end: 9, text: CENTO_E_VINTE }], 300, 24));
    expect(v1.cues).toEqual(segmentsToCues([{ start: 0, end: 9, text: CENTO_E_VINTE }], 300));
    expect(Math.max(...v2.cues.flatMap((c) => c.lines.map((l) => l.length)))).toBeLessThanOrEqual(24);
    expect(Math.max(...v1.cues.flatMap((c) => c.lines.map((l) => l.length)))).toBeGreaterThan(24);
  });
});

describe("fase 14 (3a) — o vídeo no retângulo da geometria", () => {
  const base = {
    videoPath: "/tmp/clip.mp4",
    overlayPath: "/tmp/overlay.png",
    out: "/tmp/out.mp4",
    hasEmbeddedAudio: true,
    maxSeconds: 300,
  };
  const filtroDe = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
  const semFiltro = (args: string[]) => args.filter((_, i) => args[i - 1] !== "-filter_complex");

  it("16:9: o clipe na largura toda logo abaixo do título, a legenda e o card por cima de tudo", () => {
    const sub = "drawtext=text='legenda'";
    const card = "drawtext=text='card'";
    const args = buildTweetReelArgs({ ...base, subtitlesFilter: sub, endCardFilter: card, geometria: HORIZONTAL });
    expect(filtroDe(args)).toBe(
      "[1:v]scale=1080:608:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[clip];" +
        "[0:v][clip]overlay=x='0+(1080-w)/2':y='628+(608-h)/2':shortest=1[bg];" +
        `[bg][2:v]overlay=x=0:y=0,${sub},${card}[v];[1:a]loudnorm=I=-14:TP=-1:LRA=11[aout]`
    );
  });

  it("9:16: o clipe centrado na horizontal, da base do título até o fim do canvas", () => {
    expect(filtroDe(buildTweetReelArgs({ ...base, geometria: VERTICAL }))).toContain(
      "[1:v]scale=726:1292:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[clip];" +
        "[0:v][clip]overlay=x='178+(726-w)/2':y='628+(1292-h)/2':shortest=1[bg]"
    );
  });

  it("só o filter_complex muda: entradas, áudio, codec, faststart, teto e -shortest são os de sempre", () => {
    for (const extra of [
      { hasEmbeddedAudio: true },
      { hasEmbeddedAudio: false },
      { hasEmbeddedAudio: false, audioPath: "/tmp/a.m4a" },
    ]) {
      const v1 = buildTweetReelArgs({ ...base, ...extra });
      const v2 = buildTweetReelArgs({ ...base, ...extra, geometria: HORIZONTAL });
      expect(semFiltro(v2)).toEqual(semFiltro(v1));
      expect(filtroDe(v2)).not.toBe(filtroDe(v1));
      expect(buildTweetReelArgs({ ...base, ...extra, geometria: null })).toEqual(v1);
    }
  });
});

describe("fase 14 (3a) — card final na geometria v2", () => {
  /** Fase 14 (3d) — o painel do card v2 (o drawbox antes dos textos). */
  const painelDe = (f: string) => {
    const m = f.match(/^drawbox=x=(\d+):y=(\d+):w=(\d+):h=(\d+):color=([^:]+):t=fill:enable='([^']*)'/)!;
    return { x: +m[1], y: +m[2], largura: +m[3], altura: +m[4], cor: m[5], enable: m[6] };
  };
  /** Os drawtext do card (sem o painel). */
  const textosDe = (f: string) => partes(f).filter((p) => p.startsWith("drawtext="));
  const baseDe = (p: string) => Number(p.match(/:y=(\d+)-ascent:/)![1]);

  it("centrado em y=928 (meio da parte livre do vídeo 16:9), na largura útil", () => {
    const f = buildEndCardDrawtext("Claude ou ChatGPT, pra isso?", 30, FONTE, HORIZONTAL.cardFinal);
    const [p] = textosDe(f);
    expect(numero(p, "fontsize")).toBe(46);
    // Fase 14 (3d) — 1 linha: tinta 44 + 11 e o respiro de 18 em cima e
    // embaixo = painel de 91 px, de 928 − 46 = 882; linha de base em 882 + 18 + 44.
    const painel = painelDe(f);
    expect(painel).toMatchObject({ y: 882, altura: 91, cor: "black@0.85" });
    expect(baseDe(p)).toBe(944);
    expect(p).toContain("x='max(78\\,(910-text_w)/2)'");
    expect(p).toContain("enable='between(t\\,27.7\\,29.7)'");
    expect(painel.enable).toBe("between(t\\,27.7\\,29.7)");
    // O painel na largura útil inteira (60 a 850): o texto, centrado em 455, no meio dele.
    expect(painel).toMatchObject({ x: 60, largura: 790 });
    expect(larguraDoTexto("Claude ou ChatGPT, pra isso?", 46) + 36).toBeLessThanOrEqual(painel.largura);
  });

  it.each(SEIS)("%s: o maior card (3 linhas) entre o título e a legenda, dentro da área segura", (_n, g) => {
    const q = "Você trocaria o editor que usa hoje por esse app novo ou não?";
    const f = buildEndCardDrawtext(q, 40, FONTE, g.cardFinal);
    const ps = textosDe(f);
    expect(ps).toHaveLength(3);
    const painel = painelDe(f);
    expect(painel.y).toBeGreaterThanOrEqual(g.titulo.base);
    expect(painel.y + painel.altura).toBeLessThanOrEqual(g.legenda.topo);
    expect(painel.x).toBeGreaterThanOrEqual(AREA_SEGURA.esquerda);
    expect(painel.x + painel.largura).toBeLessThanOrEqual(AREA_SEGURA.direita);
    for (const p of ps) {
      const fs = numero(p, "fontsize");
      const base = baseDe(p);
      // A tinta de cada linha dentro do painel, com o respiro.
      expect(base - Math.ceil(0.95 * fs) - 18).toBeGreaterThanOrEqual(painel.y);
      expect(base + Math.ceil(0.23 * fs) + 18).toBeLessThanOrEqual(painel.y + painel.altura);
      const texto = p.match(/text='([^']*)'/)![1].replace(/\\/g, "");
      expect(larguraDoTexto(texto, fs) + 2 * 18).toBeLessThanOrEqual(painel.largura);
      // Sem caixa por linha: o painel é a caixa.
      expect(p).not.toContain("box=1");
    }
  });

  it("pergunta em caixa alta larga: a fonte encolhe até caber", () => {
    const f = buildEndCardDrawtext("QUAL VOCÊ ESCOLHE: A OU B?", 40, FONTE, HORIZONTAL.cardFinal);
    const [p] = textosDe(f);
    const fs = numero(p, "fontsize");
    expect(larguraDoTexto("QUAL VOCÊ ESCOLHE: A OU B?", fs) + 36).toBeLessThanOrEqual(790);
    expect(painelDe(f).largura).toBeLessThanOrEqual(790);
  });

  it("3d: as 3 linhas são repartidas por igual — o \"não?\" não fica sozinho na última", () => {
    const q = "Você usaria rascunho em 480p pra renderizar em 4K: sim ou não?";
    const linhas = textosDe(buildEndCardDrawtext(q, 40, FONTE, HORIZONTAL.cardFinal)).map(
      (p) => p.match(/text='([^']*)'/)![1]
    );
    expect(linhas).toEqual(["Você usaria rascunho", "em 480p pra renderizar", "em 4K\\: sim ou não?"]);
    // A v1 continua com a quebra de sempre (gulosa nas 3 linhas).
    const v1 = partes(buildEndCardDrawtext(q, 40, FONTE)).map((p) => p.match(/text='([^']*)'/)![1]);
    expect(v1).toEqual(["Você usaria rascunho em 480p", "pra renderizar em 4K\\: sim ou", "não?"]);
  });

  it("sem a geometria = o card de sempre", () => {
    const v1 = buildEndCardDrawtext("Claude ou ChatGPT?", 40, FONTE);
    expect(buildEndCardDrawtext("Claude ou ChatGPT?", 40, FONTE, null)).toBe(v1);
    expect(buildEndCardDrawtext("Claude ou ChatGPT?", 40, FONTE, undefined)).toBe(v1);
    expect(buildEndCardDrawtext(null, 40, FONTE, HORIZONTAL.cardFinal)).toBe("");
    expect(buildEndCardDrawtext("Claude ou ChatGPT?", null, FONTE, HORIZONTAL.cardFinal)).toBe("");
  });
});

describe("fase 14 (3a) — faixa do Story na geometria v2", () => {
  const ARQUIVO = "/app/src/python/fonts/Inter-Bold.ttf";
  const faixaDo = (f: string) => {
    const m = f.match(/drawbox=x=0:y=(\d+):w=(\d+):h=(\d+)/)!;
    return { topo: Number(m[1]), largura: Number(m[2]), altura: Number(m[3]) };
  };
  /** y de cada texto (as duas linhas da CTA e o @), sem o da faixa. */
  const ysDosTextos = (f: string) =>
    f
      .split(/,(?=draw)/)
      .filter((p) => p.startsWith("drawtext="))
      .map((p) => Number(p.match(/:y=(\d+)/)![1]));

  it("16:9: a faixa da CTA em [728, 1128], com as linhas e o @ na mesma posição relativa de sempre", () => {
    const f = buildStoryFilter(ARQUIVO, "@inteligenciafelix", HORIZONTAL.story);
    expect(faixaDo(f)).toEqual({ topo: 728, largura: 1080, altura: 400 });
    expect(ysDosTextos(f)).toEqual([780, 900, 1044]);
    const v1 = buildStoryFilter(ARQUIVO, "@inteligenciafelix");
    expect(ysDosTextos(v1)).toEqual([812, 932, 1076]);
    expect(ysDosTextos(f).map((y) => y - 728)).toEqual(ysDosTextos(v1).map((y) => y - 760));
  });

  it.each(SEIS)("%s: a CTA cobre o vídeo, nunca a legenda nem o título; centrada (regra do M-204d)", (_n, g) => {
    const f = buildStoryFilter(ARQUIVO, "@x", g.story);
    const { topo, altura } = faixaDo(f);
    expect(topo).toBeGreaterThanOrEqual(g.titulo.base);
    expect(topo + altura).toBeLessThanOrEqual(g.legenda.topo);
    expect(Math.abs(topo + altura / 2 - 960) / 1920).toBeLessThan(0.05);
    for (const y of [topo, topo + altura, ...ysDosTextos(f)]) {
      expect(y).toBeGreaterThan(250);
      expect(y).toBeLessThan(1920 - 250);
    }
  });

  it("faixa mais baixa que 400 px: as linhas encolhem junto e continuam dentro dela", () => {
    const f = buildStoryFilter(ARQUIVO, "@x", { topo: 700, altura: 340 });
    expect(faixaDo(f)).toMatchObject({ topo: 700, altura: 340 });
    const ys = ysDosTextos(f);
    expect(ys).toHaveLength(3);
    for (const y of ys) {
      expect(y).toBeGreaterThan(700);
      expect(y).toBeLessThan(700 + 340);
    }
  });

  it("sem a geometria = o filtro de sempre", () => {
    const v1 = buildStoryFilter(ARQUIVO, "@inteligenciafelix");
    expect(buildStoryFilter(ARQUIVO, "@inteligenciafelix", null)).toBe(v1);
    expect(buildStoryFilter(ARQUIVO, "@inteligenciafelix", undefined)).toBe(v1);
    expect(faixaDo(v1)).toEqual({ topo: 760, largura: 1080, altura: 400 });
    expect(buildStoryFilter(null, "@x", HORIZONTAL.story)).toBe("");
  });
});
