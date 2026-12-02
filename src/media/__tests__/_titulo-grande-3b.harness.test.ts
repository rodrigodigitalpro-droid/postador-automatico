/**
 * HARNESS (manual, fora do npm test) — CONFERÊNCIA VISUAL do título grande
 * (fase 14, 3b).
 *
 * Para cada frase (FRASES_3B = arquivo JSON com [{ nome, frase, proporcao? }];
 * sem ele, as frases de exemplo abaixo):
 *   1. renderiza o overlay v2 pelo generate_image.py de verdade (overlay_v2 +
 *      title_bottom = 612) e lê a base real do título que ele devolve;
 *   2. refaz a geometria com essa base (geometriaComTituloBase), como a
 *      montagem;
 *   3. monta o reel pelo buildTweetReel REAL num clipe SINTÉTICO (testsrc2 +
 *      grade + moldura vermelha; nada de rede), com legenda de 2 linhas e o
 *      card final;
 *   4. extrai o quadro em 2 s com e sem as guias (y=230, base do título,
 *      y=1440 e x=850) e grava o overlay sozinho sobre preto.
 *
 * Saída: PROVA_3B_DIR (default: pasta temporária do sistema, fora do repo).
 *
 *   PROVA_3B_DIR=/caminho npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_titulo-grande-3b.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildTweetReel } from "../tweet-reel-builder.js";
import { segmentsToCues } from "../tweet-reel-subtitles.js";
import { computeLayoutV2, geometriaComTituloBase } from "../tweet-reel-layout.js";
import { lerOverlayDoTitulo } from "../tweet-reel-overlay.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SAIDA = process.env.PROVA_3B_DIR || path.join(os.tmpdir(), "prova-3b");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const PY = process.env.PYTHON_BIN || "python";

const PROPORCOES: Record<string, [number, number]> = {
  "16x9": [1920, 1080],
  "1x1": [1080, 1080],
  "3x2": [1080, 720],
  "9x16": [1080, 1920],
};

const EXEMPLO = [
  { nome: "curta", frase: "Robô dobra roupa sozinho" },
  { nome: "tres-linhas", frase: "Robô humanoide dobra roupa sozinho em demonstração ao vivo" },
];

function clipeSintetico(out: string, largura: number, altura: number) {
  execFileSync(
    FFMPEG,
    [
      "-y", "-f", "lavfi", "-i", `testsrc2=size=${largura}x${altura}:rate=30:duration=10`,
      "-f", "lavfi", "-i", "sine=frequency=440:duration=10",
      "-vf", "drawgrid=w=iw/8:h=ih/8:t=2:c=white@0.6,drawbox=x=0:y=0:w=iw:h=ih:color=red:t=10",
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
    ],
    { stdio: "pipe" }
  );
}

function overlayV2(frase: string) {
  const args = {
    tweet_overlay: true,
    width: 1080,
    height: 1920,
    niche: "inteligência artificial",
    author_name: "Rodrigo Felix",
    instagram_handle: "postador.ai",
    avatar_path: null,
    phrase: frase,
    show_read_caption: false,
    tweet_card: true,
    title_bottom: 612,
    overlay_v2: true,
  };
  const r = spawnSync(PY, [path.join(ROOT, "src", "python", "generate_image.py"), JSON.stringify(args)], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`overlay falhou: ${r.stderr?.toString()}`);
  return lerOverlayDoTitulo(r.stdout.toString("utf-8"), r.stderr.toString("utf-8"), true);
}

function quadro(mp4: string, segundos: number, png: string, guias: number[] | null) {
  const filtro = guias
    ? [
        ...guias.map((y, i) => `drawbox=x=0:y=${y}:w=1080:h=2:color=${i === 1 ? "lime" : "magenta"}:t=fill`),
        "drawbox=x=850:y=0:w=2:h=1920:color=magenta:t=fill",
      ].join(",")
    : null;
  execFileSync(
    FFMPEG,
    ["-y", "-ss", String(segundos), "-i", mp4, "-frames:v", "1", ...(filtro ? ["-vf", filtro] : []), png],
    { stdio: "pipe" }
  );
}

describe("fase 14 (3b) — conferência visual do título grande", () => {
  it("monta um reel v2 por frase e salva os quadros", async () => {
    fs.mkdirSync(SAIDA, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prova-3b-"));
    const frases: Array<{ nome: string; frase: string; proporcao?: string }> = process.env.FRASES_3B
      ? JSON.parse(fs.readFileSync(process.env.FRASES_3B, "utf8"))
      : EXEMPLO;
    const legendas = segmentsToCues(
      [{ start: 0.3, end: 9.6, text: "Hoje ele já dobra roupa, separa peças sozinho." }],
      300,
      24
    );
    const relatorio: string[] = [];
    for (const { nome, frase, proporcao = "16x9" } of frases) {
      const [largura, altura] = PROPORCOES[proporcao];
      const clipe = path.join(tmp, `clipe-${proporcao}.mp4`);
      if (!fs.existsSync(clipe)) clipeSintetico(clipe, largura, altura);
      const overlay = overlayV2(frase);
      expect(overlay.tituloBase).not.toBeNull();
      fs.writeFileSync(path.join(SAIDA, `overlay-${nome}.png`), overlay.png);
      const geometria = geometriaComTituloBase(computeLayoutV2({ largura, altura }), overlay.tituloBase)!;
      const { buffer } = await buildTweetReel({
        videoPath: clipe,
        overlayPng: overlay.png,
        jobId: `prova-3b-${nome}`,
        subtitles: legendas,
        endCardQuestion: "Você deixaria um robô dobrar sua roupa?",
        geometria,
      });
      const mp4 = path.join(SAIDA, `reel-${nome}.mp4`);
      fs.writeFileSync(mp4, buffer);
      quadro(mp4, 2, path.join(SAIDA, `quadro-${nome}.png`), null);
      quadro(mp4, 2, path.join(SAIDA, `quadro-${nome}-guias.png`), [230, overlay.tituloBase!, 1440]);
      relatorio.push(
        `${nome} (${proporcao}): "${frase}" — título até y=${overlay.tituloBase}; vídeo ${geometria.video.largura}x${geometria.video.altura} em y=${geometria.video.y}; legenda ${geometria.legenda.modo} ${geometria.legenda.topo}–${geometria.legenda.base}`
      );
    }
    fs.writeFileSync(path.join(SAIDA, "relatorio.txt"), relatorio.join("\n") + "\n");
    fs.rmSync(tmp, { recursive: true, force: true });
  }, 900_000);
});
