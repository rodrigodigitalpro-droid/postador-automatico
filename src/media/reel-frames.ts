// src/media/reel-frames.ts
//
// M-127 — EXTRAÇÃO DE FRAMES do MP4 final pro EDITOR-CHEFE VISUAL do reel.
//
// POR QUÊ: o juiz multimodal (src/generation/visual-qa.ts, reviewRenderedReel)
// não assiste vídeo — ele julga FRAMES AMOSTRADOS. Este módulo pega o Buffer do
// MP4 que o video-task acabou de montar e devolve 6-8 JPEGs espaçados ao longo
// da duração (ordem temporal, o 1º cai no gancho dos primeiros segundos).
// Mesmo comando dos harnesses de prova visual (_reelv5-m112, _tweetreel-m111):
// `ffmpeg -ss t -i in.mp4 -frames:v 1 out.jpg` — seek por timestamp, 1 frame.
//
// FILOSOFIA DE FALHA (igual visual-qa): QUALQUER erro (ffmpeg ausente, MP4
// corrompido, disco cheio) → [] e o chamador segue SEM o juiz — a extração
// NUNCA derruba a produção do reel. Frame individual que falhar é pulado
// (o juiz funciona com menos frames).
//
// ISOLADO num módulo próprio de propósito: o video-task o mocka nos testes
// (determinístico, sem ffmpeg real) — só os harnesses manuais rodam ffmpeg.
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

/** Mesmo padrão dos builders (anim-reel/tweet-reel): binário via env em prod. */
function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/**
 * Quantos frames amostrar por reel (mandato M-127: 6-8). 7 = ponto médio —
 * cobre reels de ~7 cenas com ~1 frame por cena sem estourar o teto de imagens
 * do juiz (VISUAL_QA_MAX_IMAGES=10, que ainda desconta nada aqui).
 */
export const REEL_QA_FRAME_COUNT = 7;

/**
 * Timestamps (em SEGUNDOS) espaçados pro sampling: ponto MÉDIO de N fatias
 * iguais da duração. Evita t=0 (fade-in/cartela ainda montando) e o último
 * instante (frame de encerramento), e distribui 1 amostra por "região" do
 * reel — se cada cena dura o mesmo, cai ~1 frame por cena. PURA (testável
 * sem ffmpeg).
 */
export function frameTimestamps(durationMs: number, count: number): number[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || count <= 0) return [];
  const durationSec = durationMs / 1000;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(((i + 0.5) / count) * durationSec);
  }
  return out;
}

/**
 * Extrai `count` frames JPEG do MP4 (Buffer) em ordem temporal.
 *
 * Grava o MP4 num dir temp exclusivo, roda 1 ffmpeg por timestamp
 * (`-ss t -i in.mp4 -frames:v 1 -q:v 3 frame.jpg` — JPEG q3 ≈ 100-300KB/frame
 * em 1080x1920, leve o bastante pra 7 frames inline em base64 no Gemini) e
 * limpa TUDO no finally. Qualquer falha global → []; falha de frame individual
 * → frame pulado (o juiz trabalha com o que houver). NUNCA lança.
 */
export async function extractReelFrames(
  videoBuffer: Buffer,
  durationMs: number,
  count: number = REEL_QA_FRAME_COUNT
): Promise<Buffer[]> {
  if (!videoBuffer || videoBuffer.length === 0) return [];
  const times = frameTimestamps(durationMs, count);
  if (times.length === 0) return [];

  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), "reel-qa-"));
    const mp4Path = join(dir, "reel.mp4");
    await writeFile(mp4Path, videoBuffer);

    const frames: Buffer[] = [];
    for (let i = 0; i < times.length; i++) {
      const framePath = join(dir, `frame_${i}.jpg`);
      try {
        // -ss ANTES do -i = seek rápido por keyframe (padrão dos harnesses);
        // precisão de frame não importa pro juiz, só a região temporal.
        await execFileAsync(
          ffmpegBin(),
          [
            "-y",
            "-ss",
            times[i].toFixed(2),
            "-i",
            mp4Path,
            "-frames:v",
            "1",
            "-q:v",
            "3",
            framePath,
          ],
          { maxBuffer: 8 * 1024 * 1024 }
        );
        const buf = await readFile(framePath);
        if (buf.length > 0) frames.push(buf);
      } catch (err) {
        // Frame individual falhou (timestamp além do último keyframe etc.) —
        // pula e segue: o juiz funciona com menos amostras.
        console.warn(
          `[reel-frames] frame ${i} (t=${times[i].toFixed(1)}s) falhou: ${
            err instanceof Error ? err.message.slice(0, 80) : String(err)
          }`
        );
      }
    }
    return frames;
  } catch (err) {
    // Falha global (ffmpeg ausente, temp indisponível) → sem frames, sem juiz,
    // reel segue o fluxo normal. NUNCA derruba a produção.
    console.warn(
      `[reel-frames] extração indisponível (reel segue sem juiz visual): ${
        err instanceof Error ? err.message.slice(0, 120) : String(err)
      }`
    );
    return [];
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
