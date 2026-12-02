// src/media/__tests__/tweet-reel-v1-identico.test.ts
//
// Fase 14 (3a) — com TWEET_REEL_LAYOUT=v1 (o default) o tweet-reel sai BYTE A
// BYTE igual ao de antes da geometria nova.
//
// Como foi provado: ANTES de mexer no código, as funções puras que montam o
// vídeo (buildTweetReelArgs, buildSubtitleDrawtext, segmentsToCues,
// splitSubtitleScreens, wrapSubtitleLines, subtitleLayout, buildEndCardDrawtext,
// endCardLineY e buildStoryFilter) rodaram sobre as 350 entradas abaixo — áudio
// embutido, mudo e em faixa separada; teto de 300, 60 e 15 s; com e sem legenda
// e card final; texto com acento, dois-pontos, vírgula, aspas, barra invertida,
// URL maior que a linha; três cláusulas de fonte; e o corpus de 200 frases do
// teste do 2d. A saída de cada uma foi resumida (sha256) e as listas, por
// família, viraram as impressões digitais abaixo. Depois do 3a, as mesmas
// entradas têm de dar exatamente as mesmas saídas.
//
// Os testes literais do M-235/M-237 (tweet-reel-subtitles.test.ts e
// tweet-reel-end-card.test.ts) continuam valendo sem alteração; este arquivo
// cobre muito mais entradas. Se um dia o v1 mudar DE PROPÓSITO (com o OK do
// dono), o teste da família quebra e mostra a digital nova: troque o valor em
// ANTES_DO_3A no mesmo commit da mudança, dizendo por quê.
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import {
  buildSubtitleDrawtext,
  segmentsToCues,
  splitSubtitleScreens,
  subtitleLayout,
  wrapSubtitleLines,
} from "../tweet-reel-subtitles.js";
import { buildTweetReelArgs } from "../tweet-reel-builder.js";
import { buildEndCardDrawtext, endCardLineY } from "../tweet-reel-end-card.js";
import { buildStoryFilter } from "../story-variant.js";

const resumo = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

/** As 350 saídas do v1, na ordem em que foram capturadas antes do 3a. */
function saidasDoV1(): Map<string, string> {
  const out = new Map<string, string>();
  const FONTES = [
    "",
    "fontfile='C\\:/fonts/Inter-Bold.ttf':",
    "fontfile='/app/src/python/fonts/Inter-Bold.ttf':",
  ];
  const SEGMENTOS = [
    [
      { start: 0, end: 2.5, text: "Isso é o novo modelo" },
      { start: 2.5, end: 4, text: "e funciona sozinho" },
    ],
    [{ start: 0, end: 8, text: "Você mostra a tarefa uma vez e o robô consegue repetir sem nenhum código." }],
    [
      {
        start: 27,
        end: 41,
        text: "Hoje ele já dobra roupa, separa peças e arruma uma bancada inteira, e cada demonstração nova deixa o modelo um pouco melhor na próxima tarefa.",
      },
    ],
    [
      { start: 1.23456, end: 3, text: "Atenção: 50% off, hoje — it's d'água \\ de novo" },
      { start: 3, end: 9.87654, text: "https://exemplo.com/" + "x".repeat(60) },
    ],
    Array.from({ length: 20 }, (_, i) => ({
      start: i * 3,
      end: i * 3 + 2.9,
      text: `Tela número ${i + 1}, com fala que continua: ${"palavra ".repeat(i % 7)}fim`,
    })),
  ];
  SEGMENTOS.forEach((segs, i) => {
    for (const max of [Number.POSITIVE_INFINITY, 300, 30, 5]) {
      const cues = segmentsToCues(segs, max);
      out.set(`cues:${i}:${max}`, resumo(cues));
      FONTES.forEach((f, j) => {
        out.set(`sub:${i}:${max}:${j}`, resumo(buildSubtitleDrawtext(cues, f)));
      });
    }
  });

  // O corpus determinístico do teste do 2d (gerador congruente linear).
  const PALAVRAS = [
    "a", "o", "de", "que", "é", "uma", "vez", "você", "robô", "mãos", "tarefa",
    "mostra", "código.", "fábricas,", "próprias", "demonstração", "inteligência",
    "supercalifragilisticoespialidoso", "https://exemplo.com/" + "x".repeat(40),
  ];
  let semente = 2026;
  const proximo = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
  const corpus = Array.from({ length: 200 }, () =>
    Array.from(
      { length: 1 + Math.floor(proximo() * 40) },
      () => PALAVRAS[Math.floor(proximo() * PALAVRAS.length)]
    ).join(" ")
  );
  out.set("corpus:split", resumo(corpus.map((t) => splitSubtitleScreens(t))));
  out.set("corpus:wrap", resumo(corpus.map((t) => wrapSubtitleLines(t))));
  out.set(
    "corpus:cues",
    resumo(corpus.map((t, i) => segmentsToCues([{ start: i, end: i + 5, text: t }])))
  );
  out.set(
    "corpus:layout",
    resumo(corpus.map((t) => splitSubtitleScreens(t).map((tela) => subtitleLayout(tela))))
  );
  out.set(
    "corpus:sub",
    resumo(
      corpus.map((t, i) =>
        buildSubtitleDrawtext(segmentsToCues([{ start: i, end: i + 5, text: t }]), FONTES[1])
      )
    )
  );

  const PERGUNTAS = [
    "Claude ou ChatGPT?",
    "Claude ou ChatGPT, pra isso?",
    "De 0 a 10, quanto isso muda teu trabalho?",
    "Você pagaria por isso: sim ou não?",
    "🤔 Claude ou ChatGPT?",
    "Você trocaria o editor de vídeo que usa hoje por esse app novo ou ficaria com o de sempre?",
    "",
    null,
  ];
  PERGUNTAS.forEach((q, i) => {
    for (const d of [null, 5, 8, 30, 40.5, 300]) {
      FONTES.forEach((f, j) => {
        out.set(`card:${i}:${d}:${j}`, resumo(buildEndCardDrawtext(q, d, f)));
      });
    }
  });
  out.set("card:lineY", resumo([1, 2, 3, 4].map((n) => endCardLineY(n))));

  for (const fonte of [null, "/app/src/python/fonts/Inter-Bold.ttf", "C:\\app\\fonts\\Inter-Bold.ttf"]) {
    for (const handle of [null, undefined, "@inteligenciafelix", "@a:b"]) {
      out.set(`story:${fonte}:${handle}`, resumo(buildStoryFilter(fonte, handle)));
    }
  }

  const sub = buildSubtitleDrawtext(segmentsToCues(SEGMENTOS[2]), FONTES[2]);
  const card = buildEndCardDrawtext("Claude ou ChatGPT?", 40, FONTES[2]);
  const audios: Array<[boolean, string | null | undefined]> = [
    [true, undefined],
    [false, undefined],
    [false, "/tmp/a.m4a"],
    [true, "/tmp/a.m4a"],
    [false, ""],
    [true, null],
  ];
  audios.forEach(([emb, ap], i) => {
    for (const max of [300, 60, 15]) {
      for (const [k, s, c] of [
        ["nada", undefined, undefined],
        ["vazios", "", ""],
        ["nulos", null, null],
        ["sub", sub, undefined],
        ["card", undefined, card],
        ["ambos", sub, card],
      ] as const) {
        out.set(
          `args:${i}:${max}:${k}`,
          resumo(
            buildTweetReelArgs({
              videoPath: "/tmp/clip.mp4",
              audioPath: ap,
              overlayPath: "/tmp/overlay.png",
              out: "/tmp/out.mp4",
              hasEmbeddedAudio: emb,
              maxSeconds: max,
              subtitlesFilter: s,
              endCardFilter: c,
            })
          )
        );
      }
    }
  });
  return out;
}

/**
 * Impressão digital de cada família: sha256 da lista dos resumos, na ordem da
 * captura. Calculadas com o código de ANTES do item 3a (commit 5b2302b).
 */
const ANTES_DO_3A: Record<string, { casos: number; digital: string }> = {
  args: { casos: 108, digital: "15056a525db60cab7ff542215cced1057b6a2b1d42b8149b0d5ae416e4adca97" },
  card: { casos: 145, digital: "49bca11d020183a0938200d4773cbd3e8d04e0160a0deb4c15f82ee4c681ca9f" },
  corpus: { casos: 5, digital: "17e2654d23831c59ffe114b1b58b158932b873538e00c5a8a55710a19648bd5d" },
  cues: { casos: 20, digital: "2dd29e7800bee2ac71a421efcc637ab87129d1642d2e473873d4cd91789bc679" },
  story: { casos: 12, digital: "7dd75f3de8632a5c3b613e600fc3e6d181183eef49eec2e70d84a472f90ad42c" },
  sub: { casos: 60, digital: "0d473259c3adc80ece57fa597bab368c21a01f571db0b691cd13a0b40c5da5d9" },
};

describe("fase 14 (3a) — TWEET_REEL_LAYOUT=v1: o vídeo de antes, byte a byte", () => {
  const saidas = saidasDoV1();

  it("as 350 entradas da captura", () => {
    expect(saidas.size).toBe(350);
  });

  it.each(Object.keys(ANTES_DO_3A))("família %s: as mesmas saídas de antes do 3a", (familia) => {
    const resumos = [...saidas]
      .filter(([chave]) => chave.split(":")[0] === familia)
      .map(([, r]) => r);
    expect(resumos).toHaveLength(ANTES_DO_3A[familia].casos);
    expect(createHash("sha256").update(JSON.stringify(resumos)).digest("hex")).toBe(
      ANTES_DO_3A[familia].digital
    );
  });
});
