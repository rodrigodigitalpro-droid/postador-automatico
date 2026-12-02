// src/media/__tests__/tweet-reel-builder-v2.test.ts
//
// Fase 14 (3a) — o buildTweetReel de verdade, com o ffmpeg e o ffprobe
// simulados (child_process falso: nenhum processo roda). Trava a FIAÇÃO da
// geometria v2 dentro do montador: o retângulo do vídeo, a legenda na faixa
// dela e o card final no centro dela entram no MESMO comando; sem a geometria,
// o comando é exatamente o que as funções de sempre montam.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { chamadas } = vi.hoisted(() => ({
  chamadas: [] as Array<{ bin: string; args: string[] }>,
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
        if (args.includes("format=duration")) return { stdout: "40.000000\n", stderr: "" };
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
import { buildSubtitleDrawtext, type SubtitleCue } from "../tweet-reel-subtitles.js";
import { buildEndCardDrawtext } from "../tweet-reel-end-card.js";
import { captionFontClause } from "../video-builder.js";
import { computeLayoutV2 } from "../tweet-reel-layout.js";

const TELAS: SubtitleCue[] = [
  { start: 0.5, end: 3, lines: ["Hoje ele já dobra roupa,", "separa peças e arruma"] },
  { start: 3, end: 5, lines: ["uma bancada inteira."] },
];
const PERGUNTA = "Claude ou ChatGPT pra isso?";

beforeEach(() => {
  chamadas.length = 0;
});

/** O comando do ffmpeg da montagem (a chamada que não é do ffprobe). */
const comandoDaMontagem = () => {
  const c = chamadas.find((x) => !x.args.includes("-show_entries"));
  expect(c).toBeDefined();
  return c!.args;
};

describe("fase 14 (3a) — buildTweetReel com a geometria v2", () => {
  it("o vídeo no retângulo, a legenda na faixa e o card no centro da geometria — num comando só", async () => {
    const geometria = computeLayoutV2({ largura: 1920, altura: 1080 });
    const r = await buildTweetReel({
      videoPath: "/tmp/clipe-3a.mp4",
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3a-v2",
      subtitles: TELAS,
      endCardQuestion: PERGUNTA,
      geometria,
    });
    expect(r.buffer.length).toBe(20_000);
    const args = comandoDaMontagem();
    const fonte = captionFontClause();
    const esperado = buildTweetReelArgs({
      videoPath: "/tmp/clipe-3a.mp4",
      audioPath: undefined,
      overlayPath: args[args.indexOf("-i", args.indexOf("/tmp/clipe-3a.mp4")) + 1],
      out: args[args.length - 1],
      hasEmbeddedAudio: true,
      maxSeconds: 300,
      subtitlesFilter: buildSubtitleDrawtext(TELAS, fonte, geometria.legenda),
      endCardFilter: buildEndCardDrawtext(PERGUNTA, 40, fonte, geometria.cardFinal),
      geometria,
    });
    expect(args).toEqual(esperado);
    const filtro = args[args.indexOf("-filter_complex") + 1];
    expect(filtro).toContain("overlay=x='0+(1080-w)/2':y='628+(608-h)/2'");
    expect(filtro).toContain("y=1314-ascent");
    expect(filtro).toContain("fontsize=58");
  });

  it("sem a geometria (null ou ausente): o comando de sempre, com a legenda e o card de sempre", async () => {
    for (const geometria of [undefined, null]) {
      chamadas.length = 0;
      await buildTweetReel({
        videoPath: "/tmp/clipe-3a.mp4",
        overlayPng: Buffer.from("png-do-overlay"),
        jobId: "builder-3a-v1",
        subtitles: TELAS,
        endCardQuestion: PERGUNTA,
        geometria,
      });
      const args = comandoDaMontagem();
      const fonte = captionFontClause();
      expect(args).toEqual(
        buildTweetReelArgs({
          videoPath: "/tmp/clipe-3a.mp4",
          overlayPath: args[args.indexOf("-i", args.indexOf("/tmp/clipe-3a.mp4")) + 1],
          out: args[args.length - 1],
          hasEmbeddedAudio: true,
          maxSeconds: 300,
          subtitlesFilter: buildSubtitleDrawtext(TELAS, fonte),
          endCardFilter: buildEndCardDrawtext(PERGUNTA, 40, fonte),
        })
      );
      const filtro = args[args.indexOf("-filter_complex") + 1];
      expect(filtro).toContain("scale=1080:1152:force_original_aspect_ratio=decrease");
      expect(filtro).not.toContain("ascent");
    }
  });

  it("a sonda do montador continua a de sempre (duração e áudio); a geometria não sonda de novo", async () => {
    await buildTweetReel({
      videoPath: "/tmp/clipe-3a.mp4",
      overlayPng: Buffer.from("png-do-overlay"),
      jobId: "builder-3a-sonda",
      geometria: computeLayoutV2({ largura: 1080, altura: 1920 }),
    });
    expect(chamadas.filter((c) => c.args.includes("-show_entries"))).toHaveLength(2);
  });
});
