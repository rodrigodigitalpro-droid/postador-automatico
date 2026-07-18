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
import { pathToFileURL } from "node:url";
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

  // M-112 #video-de-fundo — CONTRATO V5: o chamador passa scene.video como CAMINHO
  // ABSOLUTO local de um mp4 de b-roll. O <video src> no HTML precisa ser RELATIVO
  // ao próprio HTML (senão o Chrome não acha o arquivo via file://), então cada
  // clipe entra no dir temp e o campo é reescrito pro nome relativo. Clipe
  // ausente/inexistente → cena cai no comportamento atual (imagem/ícone) sem
  // quebrar o render (mesma doutrina de fallback gracioso do motor).
  //
  // M-150 — TRANSCODE pra WebM/VP8 720p (caso real 17/07: reel de prod saiu com
  // TODAS as cenas planas — coverage aprovou porque scene.video existia, mas o
  // Chrome do container não pintou o MP4; em máquina CPU o H.264 1080p+ do
  // Pixabay seeka lento (timeouts de 500ms) e chromium de servidor pode nem TER
  // codec H.264, que é proprietário). VP8 é codec LIVRE (todo Chromium decodifica)
  // e 720p sem áudio seeka rápido. Transcode falhou → copia o mp4 como antes
  // (nunca pior que o comportamento anterior).
  let hasBgVideo = false;
  for (let i = 0; i < data.scenes.length; i++) {
    const abs = data.scenes[i].video;
    if (!abs) continue;
    if (!existsSync(abs)) {
      console.warn(`[anim-reel] clipe de fundo ausente na cena ${i}: ${abs} — sem vídeo nessa cena`);
      data.scenes[i] = { ...data.scenes[i], video: undefined };
      continue;
    }
    let rel = `scene_${i}.webm`;
    try {
      await execFileAsync(
        ffmpegBin(),
        [
          "-y",
          "-i",
          abs,
          "-an",
          "-vf",
          "scale=-2:1280:force_original_aspect_ratio=increase,crop=720:1280",
          "-c:v",
          "libvpx",
          "-b:v",
          "1200k",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          path.join(dir, rel),
        ],
        { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }
      );
    } catch (err) {
      console.warn(
        `[anim-reel] M-150: transcode WebM da cena ${i} falhou (${
          err instanceof Error ? err.message.slice(0, 90) : String(err)
        }) — usando o mp4 original`
      );
      rel = `scene_${i}.mp4`;
      await fs.copyFile(abs, path.join(dir, rel));
    }
    // reescreve pro nome RELATIVO (o HTML vive no mesmo dir → file:// resolve)
    data.scenes[i] = { ...data.scenes[i], video: rel };
    hasBgVideo = true;
  }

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
        // M-112 #video-de-fundo — o <video> de fundo precisa poder tocar sem gesto
        // do usuário (headless não tem clique) e carregar mp4 via file:// relativo.
        "--autoplay-policy=no-user-gesture-required",
        "--allow-file-access-from-files",
      ],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    // M-112 #video-de-fundo — escreve o HTML em <tmp>/reel.html e navega via
    // file:// (NÃO page.setContent): com setContent a origem é "about:blank" e o
    // <video src="scene_0.mp4"> relativo NÃO resolve. Com file:// o mesmo dir do
    // HTML tem os scene_<i>.mp4 copiados, então o vídeo carrega.
    const htmlPath = path.join(dir, "reel.html");
    await fs.writeFile(htmlPath, renderTemplateWithData(data), "utf8");
    const fileUrl = pathToFileURL(htmlPath).href;
    await page.goto(fileUrl, { waitUntil: "load" });
    // fontes prontas + script do template executado. (globalThis evita exigir a
    // lib DOM no typecheck — o callback roda no contexto do browser.)
    await page.evaluate(
      () => (globalThis as any).document && (globalThis as any).document.fonts && (globalThis as any).document.fonts.ready
    );
    // M-112 #video-de-fundo — quando há clipe(s) de fundo, aguarda TODAS as <video>
    // com readyState>=2 (HAVE_CURRENT_DATA) antes do 1º frame — senão o começo do
    // reel sai com fundo preto/parcial. Teto de 10s (b-roll local carrega rápido);
    // estourou → segue mesmo assim (frames iniciais podem ficar levemente crus, mas
    // nunca trava a geração — doutrina de fallback gracioso).
    if (hasBgVideo) {
      const readyDeadline = Date.now() + 10_000;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const ready = await page.evaluate(
          () => (globalThis as any).__videosReady && (globalThis as any).__videosReady()
        );
        if (ready || Date.now() > readyDeadline) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      // M-150 — SONDA de diagnóstico: estado REAL de cada <video> depois da
      // espera. readyState<2 = o Chrome NÃO decodificou (codec ausente/arquivo
      // ruim) — é o log que diferencia "codec" de "lentidão" em prod (caso
      // 17/07: cenas planas sem nenhum log acionável). error != null idem.
      const videoStates = await page.evaluate(() => {
        const doc = (globalThis as any).document;
        const vids = Array.from(doc.querySelectorAll("video")) as any[];
        return vids.map((v, i) => ({
          i,
          src: String(v.getAttribute("src") ?? ""),
          readyState: v.readyState as number,
          error: v.error ? String(v.error.code) : null,
        }));
      });
      const broken = videoStates.filter(
        (v: { readyState: number; error: string | null }) =>
          v.readyState < 2 || v.error !== null
      );
      if (broken.length > 0) {
        console.warn(
          `[anim-reel] M-150: ${broken.length}/${videoStates.length} vídeo(s) de fundo NÃO carregaram ` +
            `(codec/arquivo): ${JSON.stringify(broken)} — essas cenas sairão sem fundo`
        );
      } else {
        console.log(
          `[anim-reel] M-150: ${videoStates.length} vídeo(s) de fundo carregados e prontos`
        );
      }
    }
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
      // M-112 #video-de-fundo — DEPOIS de seek(t): aguarda o <video> da cena ativa
      // terminar de seekar (!__seeking()) pra o screenshot capturar o frame CERTO do
      // clipe. Poll de ~10ms com teto de 500ms/frame (vídeo local seeka em ~1-2 polls);
      // sem clipe de fundo, __seeking() é sempre false → loop cai no 1º check (sem custo).
      if (hasBgVideo) {
        // M-150 — teto de seek sobe de 500ms → 2000ms (env REEL_SEEK_TIMEOUT_MS):
        // na máquina CPU do container, 500ms estourava em massa e os frames
        // saíam SEM o vídeo pintado (o "reel de slides" de 17/07). Com os clipes
        // em WebM 720p o seek típico cai pra ~1-2 polls; o teto maior é só a
        // folga pro pior caso.
        const seekTimeoutMs = Number(process.env.REEL_SEEK_TIMEOUT_MS ?? 2000);
        const seekDeadline = Date.now() + seekTimeoutMs;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          const seeking = await page.evaluate(
            () => (globalThis as any).__seeking && (globalThis as any).__seeking()
          );
          if (!seeking) break;
          if (Date.now() > seekDeadline) {
            // review M-112 — timeout silencioso escondia frame borrado/atrasado.
            console.warn(
              `[anim-reel] seek timeout (${seekTimeoutMs}ms) no frame ${i} — frame pode estar atrasado`
            );
            break;
          }
          await new Promise((r) => setTimeout(r, 10));
        }
      }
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
