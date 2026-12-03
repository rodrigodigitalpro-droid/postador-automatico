// src/media/__tests__/tweet-reel-builder-abertura.test.ts
//
// Fase 14 (3c) — a ABERTURA NO RESULTADO dentro do montador: buildTweetReelArgs
// com `startAt` e o buildTweetReel de verdade com o pedido de abertura, com o
// ffmpeg e o ffprobe simulados (child_process falso: nenhum processo roda).
//
// Regra travada:
//   • `-ss` antes do `-i` do clipe e do `-i` do áudio separado — nunca antes do
//     canvas nem do overlay; o filtro não muda;
//   • o FIM nunca é cortado (M-164): o teto `-t` desconta o início, `-shortest`
//     e o `shortest=1` do overlay terminam o reel junto com o clipe — a duração
//     final é min(fonte, teto) − início, e o card final fica no fim do clipe;
//   • legendas no mesmo deslocamento (as de antes do início somem; a que
//     atravessa o início fica só com fala medida depois do corte);
//   • o corte só tira a abertura (revisão do 3c): resultado depois dos 5 s não
//     corta;
//   • sem pedido, com pedido que não corta, ou com `startAt` ausente/0/inválido:
//     o comando de antes, byte a byte.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { chamadas, sonda } = vi.hoisted(() => ({
  chamadas: [] as Array<{ bin: string; args: string[] }>,
  sonda: { duracao: "40.000000" },
}));

vi.mock("child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("child_process")>();
  const { writeFile } = await import("node:fs/promises");
  const { promisify: promisificar } = await import("node:util");
  const falso = Object.assign(
    () => {
      throw new Error("o montador usa a versão promisificada do execFile");
    },
    {
      [promisificar.custom]: async (bin: string, args: string[]) => {
        chamadas.push({ bin, args });
        if (args.includes("format=duration")) return { stdout: `${sonda.duracao}\n`, stderr: "" };
        if (args.includes("stream=index")) return { stdout: "1\n", stderr: "" }; // tem áudio
        // ffmpeg da montagem: um MP4 "grande o bastante" no caminho de saída
        await writeFile(args[args.length - 1], Buffer.alloc(20_000, 1));
        return { stdout: "", stderr: "" };
      },
    }
  );
  return { ...real, execFile: falso, default: { ...real, execFile: falso } };
});

import { buildTweetReel, buildTweetReelArgs } from "../tweet-reel-builder.js";
import { buildSubtitleDrawtext, segmentsToCues, type SubtitleCue } from "../tweet-reel-subtitles.js";
import { buildEndCardDrawtext } from "../tweet-reel-end-card.js";
import { captionFontClause } from "../video-builder.js";
import { computeLayoutV2 } from "../tweet-reel-layout.js";
import { deslocarTelas, duracaoDoReel, type PedidoDeAbertura } from "../tweet-reel-abertura.js";

const CLIPE = "/tmp/clipe-3c.mp4";
const AUDIO = "/tmp/audio-3c.m4a";
const PERGUNTA = "Claude ou ChatGPT pra isso?";
/** Telas em segundos do CLIPE (o que a legenda entrega ao montador). */
const TELAS: SubtitleCue[] = [
  { start: 0.4, end: 2, lines: ["Oi, pessoal, hoje eu"] },
  { start: 2, end: 4.5, lines: ["vou mostrar uma coisa"] },
  { start: 8, end: 12, lines: ["Olha o carro fazendo a curva"] },
  { start: 20, end: 24, lines: ["e ninguém está dirigindo."] },
];
/** A fala que o detector mediu (a 2ª tela, o Gemini adiantou: a fala dela começa aos 3,3 s). */
const FALA = [
  { start: 0.4, end: 1.9 },
  { start: 3.3, end: 4.4 },
  { start: 8.1, end: 11.8 },
  { start: 20.1, end: 23.6 },
];
/** O resultado no 2º quadro, aos 3 s (o keyframe seguinte no X), em silêncio. */
const PEDIDO: PedidoDeAbertura = { resultadoEmSegundos: 3, quadroDoResultado: 1, trechosDoDetector: FALA };

beforeEach(() => {
  chamadas.length = 0;
  sonda.duracao = "40.000000";
  delete process.env.TWEET_REEL_MAX_SECONDS;
  delete process.env.TWEET_REEL_MIN_SECONDS;
});

/** O comando do ffmpeg da montagem (a chamada que não é do ffprobe). */
const comandoDaMontagem = () => {
  const c = chamadas.find((x) => !x.args.includes("-show_entries"));
  expect(c).toBeDefined();
  return c!.args;
};
const overlayDe = (args: string[]) => args[args.indexOf("-i", args.indexOf(CLIPE)) + 1];
const valorDe = (args: string[], opcao: string) => args[args.indexOf(opcao) + 1];
/** As posições de cada `-ss` e o que vem logo depois dele. */
const buscas = (args: string[]) =>
  args.flatMap((a, i) => (a === "-ss" ? [{ em: args[i + 1], entrada: args[i + 3] }] : []));

const BASE = {
  videoPath: CLIPE,
  overlayPath: "/tmp/overlay.png",
  out: "/tmp/out.mp4",
  hasEmbeddedAudio: true,
  maxSeconds: 300,
};

describe("fase 14 (3c) — buildTweetReelArgs com startAt", () => {
  it("áudio embutido: -ss antes do -i do clipe (e só dele); -t desconta o início; o filtro não muda", () => {
    const args = buildTweetReelArgs({ ...BASE, startAt: 8.6 });
    expect(buscas(args)).toEqual([{ em: "8.6", entrada: CLIPE }]);
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual(["-ss", "8.6", "-i", CLIPE]);
    expect(valorDe(args, "-t")).toBe("291.4");
    expect(args).toContain("-shortest");
    const sem = buildTweetReelArgs(BASE);
    expect(valorDe(args, "-filter_complex")).toBe(valorDe(sem, "-filter_complex"));
    // tirando a busca e o teto, é o comando de sempre
    const semBusca = args.filter((_, i) => i !== args.indexOf("-ss") && i !== args.indexOf("-ss") + 1);
    semBusca[semBusca.indexOf("-t") + 1] = "300";
    expect(semBusca).toEqual(sem);
  });

  it("áudio separado (DASH): as duas entradas buscam o mesmo instante; canvas e overlay não", () => {
    const args = buildTweetReelArgs({ ...BASE, hasEmbeddedAudio: false, audioPath: AUDIO, startAt: 8.6 });
    expect(buscas(args)).toEqual([
      { em: "8.6", entrada: CLIPE },
      { em: "8.6", entrada: AUDIO },
    ]);
    expect(args.slice(0, 5)).toEqual(["-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30"]);
    expect(args[args.indexOf("/tmp/overlay.png") - 2]).toBe(CLIPE);
    expect(valorDe(args, "-filter_complex")).toContain("[3:a]loudnorm");
  });

  it("geometria v2 e legenda: a busca não mexe em nada além do -ss e do -t", () => {
    const geometria = computeLayoutV2({ largura: 1920, altura: 1080 });
    const extras = {
      geometria,
      subtitlesFilter: buildSubtitleDrawtext(deslocarTelas(TELAS, 8.6), captionFontClause(), geometria.legenda),
      endCardFilter: buildEndCardDrawtext(PERGUNTA, 31.4, captionFontClause(), geometria.cardFinal),
    };
    const com = buildTweetReelArgs({ ...BASE, ...extras, startAt: 8.6 });
    const sem = buildTweetReelArgs({ ...BASE, ...extras });
    expect(valorDe(com, "-filter_complex")).toBe(valorDe(sem, "-filter_complex"));
    expect(com.length).toBe(sem.length + 2);
  });

  it("startAt ausente, nulo, 0, negativo, inválido ou além do teto: o comando de antes, byte a byte (108 combinações do v1)", () => {
    const sub = buildSubtitleDrawtext(segmentsToCues([{ start: 27, end: 41, text: "Hoje ele já dobra roupa." }]), "");
    const card = buildEndCardDrawtext("Claude ou ChatGPT?", 40, "");
    const audios: Array<[boolean, string | null | undefined]> = [
      [true, undefined],
      [false, undefined],
      [false, AUDIO],
      [true, AUDIO],
      [false, ""],
      [true, null],
    ];
    let casos = 0;
    for (const [hasEmbeddedAudio, audioPath] of audios) {
      for (const maxSeconds of [300, 60, 15]) {
        for (const [s, c] of [
          [undefined, undefined],
          ["", ""],
          [null, null],
          [sub, undefined],
          [undefined, card],
          [sub, card],
        ] as const) {
          const opts = { ...BASE, hasEmbeddedAudio, audioPath, maxSeconds, subtitlesFilter: s, endCardFilter: c };
          const antes = buildTweetReelArgs(opts);
          for (const startAt of [undefined, null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, maxSeconds, maxSeconds + 5]) {
            expect(buildTweetReelArgs({ ...opts, startAt })).toEqual(antes);
          }
          casos++;
        }
      }
    }
    expect(casos).toBe(108);
  });
});

describe("fase 14 (3c) — buildTweetReel com o pedido de abertura", () => {
  it("corta aos 3 s: -ss no clipe, legendas e card final no mesmo deslocamento, e o reel termina no fim do clipe", async () => {
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-corta",
      subtitles: TELAS,
      endCardQuestion: PERGUNTA,
      abertura: PEDIDO,
    });
    expect(r.abertura).toEqual({
      corta: true,
      startAt: 3,
      resultadoEmSegundos: 3,
      recuo: 0,
      motivo: "o reel começa aos 3,0 s do clipe, no resultado",
    });

    const args = comandoDaMontagem();
    const fonte = captionFontClause();
    expect(args).toEqual(
      buildTweetReelArgs({
        ...BASE,
        overlayPath: overlayDe(args),
        out: args[args.length - 1],
        subtitlesFilter: buildSubtitleDrawtext(deslocarTelas(TELAS, 3, FALA), fonte),
        endCardFilter: buildEndCardDrawtext(PERGUNTA, 40 - 3, fonte),
        startAt: 3,
      })
    );
    expect(buscas(args)).toEqual([{ em: "3", entrada: CLIPE }]);

    const filtro = valorDe(args, "-filter_complex");
    // a tela de antes do corte some; a que atravessa (com a fala dela depois
    // do corte) vira 0–1,5 s; a seguinte vem 3 s antes
    expect(filtro).not.toContain("Oi, pessoal");
    expect(filtro).toContain("vou mostrar");
    expect(filtro).toContain("between(t\\,0\\,1.5)");
    expect(filtro).toContain("between(t\\,5\\,9)");

    // O FIM: o clipe de 40 s começa aos 3 s e vai até o fim → 37 s de reel.
    const duracao = duracaoDoReel(r);
    expect(duracao).toBe(40 - 3);
    // nada corta antes do fim do clipe: o teto passa dele, e o reel acaba com o clipe
    expect(Number(valorDe(args, "-t"))).toBe(300 - 3);
    expect(Number(valorDe(args, "-t"))).toBeGreaterThan(duracao!);
    expect(args).toContain("-shortest");
    expect(filtro).toContain(":shortest=1[bg]");
    // o card final continua nos últimos 2 s do reel (somem 0,3 s antes do fim)
    expect(filtro).toContain("between(t\\,34.7\\,36.7)");
    expect(r.trimmed).toBe(false);
  });

  it("revisão do 3c: a tela que atravessa o início com a fala dela ANTES do corte some (o Gemini atrasou)", async () => {
    // Fala de 2,2 a 2,9 s, o resultado aos 3 s em silêncio e a tela da fala,
    // atrasada, de 2 a 4,5 s: o reel abriria 1,5 s com a frase sem o áudio.
    const fala = [
      { start: 0.4, end: 1.9 },
      { start: 2.2, end: 2.9 },
      { start: 8.1, end: 11.8 },
    ];
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-tela-atrasada",
      subtitles: TELAS,
      abertura: { ...PEDIDO, trechosDoDetector: fala },
    });
    expect(r.abertura).toMatchObject({ corta: true, startAt: 3, recuo: 0 });
    const filtro = valorDe(comandoDaMontagem(), "-filter_complex");
    expect(filtro).not.toContain("Oi, pessoal");
    expect(filtro).not.toContain("vou mostrar");
    expect(filtro).toContain("between(t\\,5\\,9)");
  });

  it("recuo para o começo da fala: o -ss é o do início da fala, não o do resultado", async () => {
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-fala",
      abertura: { ...PEDIDO, trechosDoDetector: [{ start: 2, end: 6 }] },
    });
    expect(r.abertura).toMatchObject({ corta: true, startAt: 1.8, recuo: 1.2 });
    expect(buscas(comandoDaMontagem())).toEqual([{ em: "1.8", entrada: CLIPE }]);
    expect(duracaoDoReel(r)).toBe(38.2);
  });

  it("áudio separado (DASH): vídeo e áudio buscam o mesmo instante", async () => {
    await buildTweetReel({
      videoPath: CLIPE,
      audioPath: AUDIO,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-dash",
      abertura: PEDIDO,
    });
    expect(buscas(comandoDaMontagem())).toEqual([
      { em: "3", entrada: CLIPE },
      { em: "3", entrada: AUDIO },
    ]);
  });

  it("clipe acima do teto: o reel vai do início até o teto — o mesmo fim de sem abertura", async () => {
    sonda.duracao = "400.000000";
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-longo",
      endCardQuestion: PERGUNTA,
      abertura: PEDIDO,
    });
    expect(r.abertura).toMatchObject({ corta: true, startAt: 3 });
    expect(r.trimmed).toBe(true);
    const args = comandoDaMontagem();
    expect(valorDe(args, "-t")).toBe("297");
    expect(duracaoDoReel(r)).toBe(297);
    // começo + duração = o teto: o fim de sempre
    expect(3 + duracaoDoReel(r)!).toBe(300);
    expect(valorDe(args, "-filter_complex")).toContain("between(t\\,294.7\\,296.7)");
  });

  it("reel cortado abaixo de 35 s: aviso de curto pela duração do reel (37 s de clipe não avisava)", async () => {
    sonda.duracao = "37.000000";
    const semAbertura = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-curto-antes",
    });
    expect(semAbertura.short).toBe(false);
    const comAbertura = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-curto",
      abertura: PEDIDO,
    });
    expect(duracaoDoReel(comAbertura)).toBe(34);
    expect(comAbertura.short).toBe(true);
  });

  it.each([
    ["resultado na abertura (quadro 0)", { quadroDoResultado: 0, resultadoEmSegundos: 0 }, "o resultado já está na abertura do vídeo"],
    ["sem a medida de fala", { trechosDoDetector: null }, "sem a medida do detector de fala"],
    // revisão do 3c — o caso do e316969e: dentro dos 40% (16 s), mas depois da abertura
    ["resultado depois da abertura (quadro 2 aos 15 s)", { resultadoEmSegundos: 15, quadroDoResultado: 2 }, "depois da abertura (até 5,0 s)"],
    ["sem conferência", { resultadoEmSegundos: null, quadroDoResultado: null }, "não apontou o quadro do resultado"],
  ] as const)("pedido que não corta (%s): o comando de antes, byte a byte", async (_n, mudanca, motivo) => {
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-nao-corta",
      subtitles: TELAS,
      endCardQuestion: PERGUNTA,
      abertura: { ...PEDIDO, ...mudanca },
    });
    expect(r.abertura?.corta).toBe(false);
    expect(r.abertura?.motivo).toContain(motivo);
    const args = comandoDaMontagem();
    const fonte = captionFontClause();
    expect(args).toEqual(
      buildTweetReelArgs({
        ...BASE,
        overlayPath: overlayDe(args),
        out: args[args.length - 1],
        subtitlesFilter: buildSubtitleDrawtext(TELAS, fonte),
        endCardFilter: buildEndCardDrawtext(PERGUNTA, 40, fonte),
      })
    );
    expect(duracaoDoReel(r)).toBe(40);
    expect(r.short).toBe(false);
  });

  it("clipe sem medida de duração: não corta (a sonda falhou)", async () => {
    sonda.duracao = "N/A";
    const r = await buildTweetReel({
      videoPath: CLIPE,
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3c-sem-sonda",
      abertura: PEDIDO,
    });
    expect(r.abertura).toEqual({ corta: false, motivo: "a duração do clipe é desconhecida" });
    expect(buscas(comandoDaMontagem())).toEqual([]);
  });

  it("sem pedido (flag off, clique manual, cliente): o comando de antes e o resultado sem a chave `abertura`", async () => {
    for (const abertura of [undefined, null]) {
      chamadas.length = 0;
      const r = await buildTweetReel({
        videoPath: CLIPE,
        overlayPng: Buffer.from("png-do-overlay"),
        jobId: "builder-3c-sem-pedido",
        subtitles: TELAS,
        endCardQuestion: PERGUNTA,
        abertura,
      });
      expect(Object.keys(r).sort()).toEqual(["buffer", "maxSeconds", "short", "sourceSeconds", "trimmed"]);
      const args = comandoDaMontagem();
      const fonte = captionFontClause();
      expect(args).toEqual(
        buildTweetReelArgs({
          ...BASE,
          overlayPath: overlayDe(args),
          out: args[args.length - 1],
          subtitlesFilter: buildSubtitleDrawtext(TELAS, fonte),
          endCardFilter: buildEndCardDrawtext(PERGUNTA, 40, fonte),
        })
      );
      expect(args).not.toContain("-ss");
    }
  });
});
