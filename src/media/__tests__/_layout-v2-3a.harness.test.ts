/**
 * HARNESS (manual, fora do npm test) — CONFERÊNCIA VISUAL da geometria v2 (fase 14, 3a).
 *
 * Para cada proporção da especificação (16:9, 3:2, 5:4, 1:1, 4:5 e 9:16):
 *   1. gera um clipe SINTÉTICO de 10 s com ffmpeg (testsrc2 + grade + moldura
 *      vermelha nas bordas do clipe + tom de áudio) — nada de rede;
 *   2. renderiza o overlay do título pelo generate_image.py de verdade, na faixa
 *      v2 (title_bottom = base do título da geometria, sem o chip);
 *   3. monta o reel pelo buildTweetReel REAL com a geometria v2, uma legenda de
 *      2 linhas (0,3–5 s), uma de 1 linha (5–9,6 s) e o card final;
 *   4. extrai os quadros em 2 s (legenda de 2 linhas) e 8,5 s (card final), e
 *      uma cópia com as linhas da área segura do Instagram (230, 1440 e 850)
 *      desenhadas, para conferir a olho;
 *   5. no 16:9 e no 1:1, também a variante de Story (faixa da geometria) e o v1.
 *
 * Saída: PROVA_3A_DIR (default: pasta temporária do sistema, fora do repo).
 *
 *   PROVA_3A_DIR=/caminho npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_layout-v2-3a.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildTweetReel } from "../tweet-reel-builder.js";
import { segmentsToCues } from "../tweet-reel-subtitles.js";
import { computeLayoutV2, type LayoutV2 } from "../tweet-reel-layout.js";
import { buildStoryVariant } from "../story-variant.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SAIDA = process.env.PROVA_3A_DIR || path.join(os.tmpdir(), "prova-3a");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const PY = process.env.PYTHON_BIN || "python";

const PROPORCOES = [
  ["16x9", 1920, 1080],
  ["3x2", 1080, 720],
  ["5x4", 1350, 1080],
  ["1x1", 1080, 1080],
  ["4x5", 1080, 1350],
  ["9x16", 1080, 1920],
] as const;

const FRASE = "Robô humanoide dobra roupa sozinho em demonstração ao vivo";

function clipeSintetico(out: string, largura: number, altura: number) {
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${largura}x${altura}:rate=30:duration=10`,
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=10",
      "-vf",
      "drawgrid=w=iw/8:h=ih/8:t=2:c=white@0.6,drawbox=x=0:y=0:w=iw:h=ih:color=red:t=10",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      out,
    ],
    { stdio: "pipe" }
  );
}

function overlay(geometria: LayoutV2 | null): Buffer {
  const args: Record<string, unknown> = {
    tweet_overlay: true,
    width: 1080,
    height: 1920,
    niche: "inteligência artificial",
    author_name: "Rodrigo Felix",
    instagram_handle: "postador.ai",
    avatar_path: null,
    phrase: FRASE,
    show_read_caption: !geometria,
    tweet_card: true,
  };
  if (geometria) args.title_bottom = geometria.titulo.base;
  const r = spawnSync(PY, [path.join(ROOT, "src", "python", "generate_image.py"), JSON.stringify(args)], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`overlay falhou: ${r.stderr?.toString()}`);
  return Buffer.from(r.stdout.toString("utf-8").trim(), "base64");
}

function quadro(mp4: string, segundos: number, png: string, comGuias: boolean) {
  const guias =
    "drawbox=x=0:y=230:w=1080:h=2:color=magenta:t=fill," +
    "drawbox=x=0:y=1440:w=1080:h=2:color=magenta:t=fill," +
    "drawbox=x=850:y=0:w=2:h=1920:color=magenta:t=fill," +
    "drawbox=x=60:y=0:w=2:h=1920:color=magenta@0.5:t=fill";
  execFileSync(
    FFMPEG,
    ["-y", "-ss", String(segundos), "-i", mp4, "-frames:v", "1", ...(comGuias ? ["-vf", guias] : []), png],
    { stdio: "pipe" }
  );
}

describe("fase 14 (3a) — conferência visual da geometria v2", () => {
  it("monta um reel v2 por proporção e salva os quadros", async () => {
    fs.mkdirSync(SAIDA, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prova-3a-"));
    const legendas = [
      ...segmentsToCues([{ start: 0.3, end: 5, text: "Hoje ele já dobra roupa, separa peças sozinho." }], 300, 24),
      ...segmentsToCues([{ start: 5, end: 9.6, text: "E ninguém ajudou." }], 300, 24),
    ];
    expect(legendas[0].lines).toHaveLength(2);
    const relatorio: string[] = [];

    for (const [nome, largura, altura] of PROPORCOES) {
      const clipe = path.join(tmp, `clipe-${nome}.mp4`);
      clipeSintetico(clipe, largura, altura);
      const geometria = computeLayoutV2({ largura, altura });
      const { buffer } = await buildTweetReel({
        videoPath: clipe,
        overlayPng: overlay(geometria),
        jobId: `prova-3a-${nome}`,
        subtitles: legendas,
        endCardQuestion: "Você deixaria um robô dobrar sua roupa?",
        geometria,
      });
      const mp4 = path.join(SAIDA, `reel-v2-${nome}.mp4`);
      fs.writeFileSync(mp4, buffer);
      quadro(mp4, 2, path.join(SAIDA, `v2-${nome}-legenda.png`), false);
      quadro(mp4, 2, path.join(SAIDA, `v2-${nome}-legenda-guias.png`), true);
      quadro(mp4, 8.5, path.join(SAIDA, `v2-${nome}-card-guias.png`), true);
      relatorio.push(
        `${nome}: vídeo ${geometria.video.largura}x${geometria.video.altura} em (${geometria.video.x},${geometria.video.y}); ` +
          `legenda ${geometria.legenda.modo} ${geometria.legenda.topo}-${geometria.legenda.base}; ` +
          `card ${geometria.cardFinal.centroY}; story ${geometria.story.topo}+${geometria.story.altura}`
      );

      if (nome === "16x9" || nome === "1x1") {
        const story = await buildStoryVariant(buffer, "@postador.ai", 10, geometria.story);
        expect(story).not.toBeNull();
        const storyMp4 = path.join(SAIDA, `story-v2-${nome}.mp4`);
        fs.writeFileSync(storyMp4, story!);
        quadro(storyMp4, 2, path.join(SAIDA, `story-v2-${nome}.png`), false);
        // O v1 do mesmo clipe, para comparar.
        const v1 = await buildTweetReel({
          videoPath: clipe,
          overlayPng: overlay(null),
          jobId: `prova-3a-${nome}-v1`,
          subtitles: segmentsToCues(
            [
              { start: 0.3, end: 5, text: "Hoje ele já dobra roupa, separa peças sozinho." },
              { start: 5, end: 9.6, text: "E ninguém ajudou." },
            ],
            300
          ),
          endCardQuestion: "Você deixaria um robô dobrar sua roupa?",
        });
        const v1Mp4 = path.join(SAIDA, `reel-v1-${nome}.mp4`);
        fs.writeFileSync(v1Mp4, v1.buffer);
        quadro(v1Mp4, 2, path.join(SAIDA, `v1-${nome}-legenda-guias.png`), true);
      }
    }
    fs.writeFileSync(path.join(SAIDA, "geometrias.txt"), relatorio.join("\n") + "\n");
    fs.rmSync(tmp, { recursive: true, force: true });
  }, 900_000);
});
