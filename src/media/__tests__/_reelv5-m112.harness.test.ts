/**
 * HARNESS DE PROVA (manual, fora do npm test) — REEL V5 (M-112 #video-de-fundo).
 *
 * Prova a INVERSÃO DE ARQUITETURA do V5: em vez de texto-first sobre gradiente, cada
 * cena roda um VÍDEO REAL de fundo (b-roll grátis) full-bleed + o texto/karaokê por
 * cima. Exercita o CAMINHO DE PRODUÇÃO REAL (buildAnimatedReel: template.ts + Chrome
 * headless via file:// + captura frame a frame com seek determinístico do <video> +
 * ffmpeg), com clipes de b-roll FAKE gerados aqui pelo ffmpeg (testsrc2 + gradients,
 * cores DISTINTAS por cena, 720p, 6s) fazendo o papel do Pexels/Pixabay.
 *
 * 4 cenas realistas:
 *   (1) HOOK com tarja vermelha + VÍDEO  (type stat — o vídeo cobre, sem number visual);
 *   (2) cena com RÓTULO DINÂMICO "VAZAMENTO NA ANTHROPIC" (kicker) + VÍDEO;
 *   (3) cena SEM rótulo + WORDMARK "Canva" + VÍDEO (vídeo tem prioridade → sem wordmark visível,
 *       prova de que o contrato de prioridade funciona; o wordmark fica no data mas o vídeo cobre);
 *   (4) CTA / NAME-REVEAL "Anthropic" SEM vídeo (fundo atual — gradiente/reveal).
 *
 * Narrations reais → karaokê AMARELO #FFE600 (palavra ativa).
 *
 * Saída: _proofs_m112/reel_v5.mp4 + 5 frames espaçados (frame_0..4.png). Rode:
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_reelv5-m112.harness.test.ts
 *
 * REGRA DE OURO da prova: o vídeo TEM que estar visível de fundo com o texto legível
 * por cima; frames de tempos DIFERENTES na MESMA cena têm que mostrar o clipe em
 * momentos diferentes (prova do seek). Os dois frames extraídos da cena 1 (frame_0 e
 * frame_1) são o par de controle desse teste do seek.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildAnimatedReel, resolveChromePath } from "../anim-reel-builder.js";
import type { AnimScene } from "../reel-template.js";
import type { NarrationSegment } from "../tts-generator.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const PROOFS = path.join(ROOT, "_proofs_m112");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

/** Duração real (s) de um MP4 via ffprobe. */
function ffprobeDurationSec(file: string): number {
  const out = execFileSync(
    FFPROBE,
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" }
  );
  return parseFloat(out.trim());
}

/**
 * Gera um clipe de b-roll FAKE (720x1280, 6s, 24fps) com movimento CLARO e cor
 * dominante distinta, pra a prova do seek ser óbvia a olho:
 *   - testsrc2 tem um relógio/contador que muda por frame (movimento inequívoco);
 *   - hue fixo por clipe → cada cena tem uma cor de fundo diferente.
 * Escreve H.264 yuv420p (o mesmo que o Pixabay entrega). Determinístico.
 */
function makeFakeBroll(dst: string, hueDeg: number): void {
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f", "lavfi",
      "-i", "testsrc2=size=720x1280:rate=24:duration=6",
      // hue fixo por clipe (cor dominante distinta) + leve zoom pra reforçar movimento
      "-vf", `hue=h=${hueDeg}:s=1.4,scale=720:1280`,
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-pix_fmt", "yuv420p",
      "-t", "6",
      dst,
    ],
    { stdio: "pipe" }
  );
}

/**
 * Segmento de narração SILENCIOSO com duração alvo (a prova é VISUAL; o áudio não
 * importa aqui). audioBuffer = mp3 de silêncio da duração pedida (o builder concatena
 * e roda ffmpeg — precisa ser um mp3 válido, não pode ser um buffer qualquer).
 */
function silentSegment(text: string, ms: number, dir: string, i: number): NarrationSegment {
  const p = path.join(dir, `sil_${i}.mp3`);
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f", "lavfi",
      "-i", "anullsrc=channel_layout=mono:sample_rate=24000",
      "-t", (ms / 1000).toFixed(3),
      "-c:a", "libmp3lame",
      "-b:a", "64k",
      p,
    ],
    { stdio: "pipe" }
  );
  return { text, durationMs: ms, audioBuffer: fs.readFileSync(p) };
}

describe("REEL V5 (M-112) — vídeo de fundo por cena, prova visual", () => {
  it("renderiza pelo builder REAL com clipe de fundo seekado por cena", async () => {
    const chrome = resolveChromePath();
    expect(chrome, "Chrome local necessário pro harness").toBeTruthy();

    // dir de trabalho pros clipes fake + audios de silêncio
    const work = path.join(os.tmpdir(), "reelv5-m112-work");
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true });

    // 3 clipes fake de cores DISTINTAS (hue 0=vermelho, 120=verde, 220=azul)
    const clip0 = path.join(work, "broll_red.mp4");
    const clip1 = path.join(work, "broll_green.mp4");
    const clip2 = path.join(work, "broll_blue.mp4");
    makeFakeBroll(clip0, 0);
    makeFakeBroll(clip1, 120);
    makeFakeBroll(clip2, 220);
    for (const c of [clip0, clip1, clip2]) {
      expect(fs.existsSync(c), `clipe fake não gerado: ${c}`).toBe(true);
    }

    // 4 cenas (durações realistas de reel). scene.video = CAMINHO ABSOLUTO (contrato
    // do chamador); o builder copia pro temp e reescreve pro nome relativo.
    const scenes: AnimScene[] = [
      // (1) HOOK: tarja vermelha (redHook liga pela cena 0) + vídeo de fundo
      {
        type: "stat",
        kicker: "OLHA ISSO",
        number: "",
        text: "o que **vazou** hoje muda tudo",
        video: clip0,
        durationMs: 2600,
      },
      // (2) rótulo DINÂMICO específico (kicker) + vídeo — prova do "rótulo específico ou nada"
      {
        type: "statement",
        kicker: "VAZAMENTO NA ANTHROPIC",
        title: "documentos internos mostram o **próximo modelo**",
        video: clip1,
        durationMs: 3000,
      },
      // (3) SEM rótulo (sem kicker) + wordmark "Canva" no data + vídeo (o vídeo tem
      // PRIORIDADE → cobre o wordmark; prova do contrato de prioridade)
      {
        type: "statement",
        title: "e isso chega pra **todo mundo** em breve",
        wordmark: "Canva",
        video: clip2,
        durationMs: 2800,
      },
      // (4) CTA + NAME-REVEAL, SEM vídeo → fundo atual (gradiente + reveal gigante)
      {
        type: "cta",
        pill: "Segue o perfil",
        text: "pra não perder a **próxima**",
        durationMs: 3000,
      },
    ];

    const narrTexts = [
      "olha isso o que vazou hoje muda tudo",
      "vazamento na anthropic documentos internos mostram o próximo modelo",
      "e isso chega pra todo mundo em breve",
      "segue o perfil pra não perder a próxima",
    ];
    const narrationSegments = scenes.map((sc, i) =>
      silentSegment(narrTexts[i], sc.durationMs!, work, i)
    );

    // RENDER pelo builder de PRODUÇÃO (mesmo código do motor)
    const mp4 = await buildAnimatedReel({
      scenes,
      narrationSegments,
      accent: "#22d3ee",
      handle: "@inteligenciafelix",
      musicBuffer: null,
      jobId: "reelv5-m112",
      reveal: "Anthropic", // name-reveal gigante na última cena
    });

    fs.mkdirSync(PROOFS, { recursive: true });
    const outMp4 = path.join(PROOFS, "reel_v5.mp4");
    fs.writeFileSync(outMp4, mp4);

    expect(mp4.length).toBeGreaterThan(50_000);

    // duração casada à narração (drift zero, tolerância 0.6s — grão/glow no encode)
    const expectedSec = narrationSegments.reduce((s, n) => s + n.durationMs, 0) / 1000;
    const actualSec = ffprobeDurationSec(outMp4);
    console.log(
      `[reelv5-m112] OUT=${outMp4} (${(mp4.length / 1024).toFixed(0)}KB) ` +
        `duração=${actualSec.toFixed(2)}s esperado≈${expectedSec.toFixed(2)}s`
    );
    expect(Math.abs(actualSec - expectedSec)).toBeLessThan(0.6);

    // 5 frames espaçados pro orquestrador VER. Os DOIS primeiros caem AMBOS na cena 1
    // (t≈0.4s e t≈2.0s) → mesmo clipe, momentos diferentes = prova do seek. Os demais
    // pegam cenas 2, 3 e a 4 (sem vídeo).
    const times = [0.4, 2.0, 4.0, 6.5, expectedSec - 1.0];
    for (let k = 0; k < times.length; k++) {
      const framePng = path.join(PROOFS, `frame_${k}.png`);
      execFileSync(
        FFMPEG,
        ["-y", "-ss", times[k].toFixed(2), "-i", outMp4, "-frames:v", "1", framePng],
        { stdio: "pipe" }
      );
      expect(fs.existsSync(framePng), `frame ${k} não extraído`).toBe(true);
    }

    fs.rmSync(work, { recursive: true, force: true });
  }, 300_000);
});
