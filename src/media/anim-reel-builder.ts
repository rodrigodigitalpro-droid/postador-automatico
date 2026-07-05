/**
 * anim-reel-builder.ts — RENDERIZADOR de produção do reel ANIMADO (M-95).
 *
 * Pipeline (espelha o harness de prova já validado, mas prod-safe):
 *   1. injeta os dados no template (reel-template.ts) e abre no Chrome headless
 *      via puppeteer-core (caminho resolvido por ambiente);
 *   2. captura frame a frame chamando window.seek(t) — estado visual é função
 *      PURA do tempo, então cada frame é determinístico e PERFEITAMENTE
 *      sincronizado com a narração (mata o drift de legenda do talking-head);
 *   3. ffmpeg junta os frames + a narração (concatenada das cenas) + música
 *      opcional (ducking) → MP4 9:16 H.264/AAC.
 *
 * Contrato: devolve o Buffer do MP4. LANÇA em qualquer falha (Chrome ausente,
 * render, ffmpeg) — o video-task cai gracioso pro caminho slideshow/b-roll.
 *
 * Custo: ZERO (Chrome + ffmpeg locais, TTS Edge grátis, fundo Pixabay grátis).
 *
 * Performance: frames JPEG (encode/IO muito mais rápido que PNG) + FPS 24 pra
 * caber no maxDuration de prod (large-1x, 900s). Um reel de ~40s = ~960 frames.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import os from "os";
import {
  renderTemplateWithData,
  type AnimScene,
  type AnimReelData,
} from "./reel-template.js";
import type { NarrationSegment } from "./tts-generator.js";

const execFileAsync = promisify(execFile);

/** Tipo estrutural mínimo do Browser do puppeteer (evita type-import ESM->CJS). */
interface PptrBrowser {
  newPage(): Promise<any>;
  close(): Promise<void>;
}

const FPS = 24;
const W = 1080;
const H = 1920;

export interface BuildAnimatedReelParams {
  /** Cenas já planejadas e COM durationMs = duração da narração da cena. */
  scenes: AnimScene[];
  /** Segmentos de narração alinhados 1:1 às cenas (ordem = ordem das cenas). */
  narrationSegments: NarrationSegment[];
  /** Cor de acento (hex). */
  accent: string;
  /** @handle no rodapé. */
  handle: string;
  /** Música de fundo (opcional) — entra com ducking sob a narração. */
  musicBuffer?: Buffer | null;
  /** Id do job (nome do dir temp). */
  jobId: string;
  /**
   * M-107 #5 — NAME-REVEAL: palavra/nome GIGANTE na última cena (cartão de
   * memorização). Repassado ao template como AnimReelData.reveal. Opcional.
   */
  reveal?: string;
}

/**
 * Resolve o executável do Chrome:
 *   1. PUPPETEER_EXECUTABLE_PATH / CHROME_PATH (prod: setado pela extensão);
 *   2. /usr/bin/google-chrome-stable (default da extensão do Trigger.dev);
 *   3. Chrome local do Windows (dev/harness).
 * Retorna null se nada existir (o caller faz fallback).
 */
export function resolveChromePath(): string | null {
  const env =
    process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH || "";
  if (env && existsSync(env)) return env;
  const candidates = [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/**
 * Renderiza o reel animado completo e devolve o Buffer do MP4.
 * Lança em qualquer falha (o caller decide o fallback).
 */
export async function buildAnimatedReel(
  params: BuildAnimatedReelParams
): Promise<Buffer> {
  const { scenes, narrationSegments, accent, handle, musicBuffer, jobId, reveal } =
    params;

  if (scenes.length === 0) throw new Error("anim-reel: sem cenas");
  if (narrationSegments.length !== scenes.length) {
    throw new Error(
      `anim-reel: narração (${narrationSegments.length}) desalinhada das cenas (${scenes.length})`
    );
  }

  const chrome = resolveChromePath();
  if (!chrome) {
    throw new Error(
      "anim-reel: Chrome indisponível (PUPPETEER_EXECUTABLE_PATH ausente e nenhum Chrome local)"
    );
  }

  // duração de cada cena = duração da narração da cena (sincronia perfeita)
  const data: AnimReelData = {
    accent,
    handle,
    scenes: scenes.map((sc, i) => ({
      ...sc,
      durationMs: narrationSegments[i].durationMs,
    })),
    // M-106 #5a — texto FALADO por cena → legenda KARAOKÊ aproximada no template
    // (palavras distribuídas proporcionalmente na janela da cena; vale pra
    // qualquer voz, sem word boundaries do TTS).
    narrations: narrationSegments.map((s) => s.text),
    // M-106 #7a — tarja vermelha do hook (doutrina M-54); REEL_RED_HOOK=off desliga.
    redHook: (process.env.REEL_RED_HOOK ?? "on").toLowerCase() !== "off",
    // M-107 #5 — name-reveal gigante no frame final (só se fornecido).
    reveal: reveal && reveal.trim() ? reveal.trim() : undefined,
  };

  const dir = path.join(os.tmpdir(), `anim-${jobId}`);
  const framesDir = path.join(dir, "frames");
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(framesDir, { recursive: true });

  let browser: PptrBrowser | null = null;
  try {
    // 1) narração concatenada (cada cena → na_i.mp3 → concat demuxer copy)
    const audioPaths: string[] = [];
    for (let i = 0; i < narrationSegments.length; i++) {
      const ap = path.join(dir, `na_${i}.mp3`);
      await fs.writeFile(ap, narrationSegments[i].audioBuffer);
      audioPaths.push(ap);
    }
    const listPath = path.join(dir, "na_list.txt");
    await fs.writeFile(
      listPath,
      audioPaths.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n")
    );
    const narrationAll = path.join(dir, "narration_all.mp3");
    await execFileAsync(
      ffmpegBin(),
      ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", narrationAll],
      { maxBuffer: 64 * 1024 * 1024 }
    );

    // 2) render dos frames (seek determinístico → screenshot JPEG)
    // import DINÂMICO: puppeteer-core é ESM-only e só é carregado quando o modo
    // animado realmente roda (não pesa o bundle dos outros caminhos).
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--single-process",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
      ],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    await page.setContent(renderTemplateWithData(data), { waitUntil: "load" });
    // fontes prontas + script do template executado. (globalThis evita exigir a
    // lib DOM no typecheck — o callback roda no contexto do browser.)
    await page.evaluate(
      () => (globalThis as any).document && (globalThis as any).document.fonts && (globalThis as any).document.fonts.ready
    );
    const total: number = await page.evaluate(
      () => (globalThis as any).__TOTAL_MS__ as number
    );
    if (!total || !isFinite(total) || total <= 0) {
      throw new Error("anim-reel: template não reportou duração total");
    }
    const n = Math.max(1, Math.round((total / 1000) * FPS));
    for (let i = 0; i < n; i++) {
      const t = (i / FPS) * 1000;
      await page.evaluate((tt: number) => (globalThis as any).seek(tt), t);
      await page.screenshot({
        path: path.join(framesDir, `f_${String(i).padStart(5, "0")}.jpg`),
        type: "jpeg",
        quality: 92,
        clip: { x: 0, y: 0, width: W, height: H },
        captureBeyondViewport: false,
      });
    }
    await browser.close();
    browser = null;

    // 3) frames + narração + música (ducking) → MP4
    const out = path.join(dir, "anim_reel.mp4");
    const framesPattern = path.join(framesDir, "f_%05d.jpg");
    const hasMusic = !!musicBuffer && musicBuffer.length > 0;
    let musicPath = "";
    if (hasMusic) {
      musicPath = path.join(dir, "music.mp3");
      await fs.writeFile(musicPath, musicBuffer!);
    }

    const args: string[] = [
      "-y",
      "-framerate",
      String(FPS),
      "-i",
      framesPattern,
      "-i",
      narrationAll,
    ];
    // M-100 — áudio de GENTE + textura de FILME (plano de upgrade profissional):
    //  • grão temporal fino + vinheta no vídeo → quebra o gradiente liso que é a
    //    assinatura nº1 de "vídeo com cara de IA";
    //  • ducking REAL por sidechain: a VOZ é o gatilho e abaixa a música só quando
    //    fala (antes a música ficava travada em 0.12 afogando a voz — o "ducking"
    //    era mentira). Música entra mais alta (0.42) e recua sob a narração;
    //  • loudnorm -14 LUFS / -1 dBTP: todo reel sai no MESMO volume competitivo do
    //    Reels e sobrevive à recompressão do Instagram.
    // M-106 #5e — GLOW/bloom nos acentos (ciano/violeta/tarja) ANTES do grão:
    // split → blur num ramo → blend screen a 30% devolve o brilho suave que
    // separa motion design de "HTML printado". Depois o grão temporal + vinheta
    // (M-100) por cima de tudo. REEL_GLOW=off desliga (custo ~10-15% no encode).
    const glowOn = (process.env.REEL_GLOW ?? "on").toLowerCase() !== "off";
    const videoFx = glowOn
      ? "[0:v]split[vb][vg];[vg]gblur=sigma=16[vgb];[vb][vgb]blend=all_mode=screen:all_opacity=0.30,noise=alls=8:allf=t+u,vignette=PI/5[v]"
      : "[0:v]noise=alls=8:allf=t+u,vignette=PI/5[v]";
    let filter: string;
    if (hasMusic) {
      args.push("-stream_loop", "-1", "-i", musicPath);
      filter =
        `${videoFx};` +
        "[1:a]asplit=2[voz][voz_key];" +
        "[2:a]volume=0.42[bg];" +
        "[bg][voz_key]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=350:makeup=1[duck];" +
        "[voz][duck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amixed];" +
        "[amixed]loudnorm=I=-14:TP=-1:LRA=11[aout]";
    } else {
      filter = `${videoFx};[1:a]loudnorm=I=-14:TP=-1:LRA=11[aout]`;
    }
    args.push("-filter_complex", filter, "-map", "[v]", "-map", "[aout]");
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-r",
      String(FPS),
      "-shortest",
      out
    );

    await execFileAsync(ffmpegBin(), args, { maxBuffer: 128 * 1024 * 1024 });

    const buffer = await fs.readFile(out);
    if (buffer.length < 10_000) {
      throw new Error(`anim-reel: MP4 suspeitosamente pequeno (${buffer.length}b)`);
    }
    return buffer;
  } finally {
    if (browser) {
      // nunca deixa o Chrome vazando processo no container
      await browser.close().catch(() => {});
    }
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
