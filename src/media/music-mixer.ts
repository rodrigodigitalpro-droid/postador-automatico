// src/media/music-mixer.ts
//
// M-140 — MIX DE TRILHA COMO PÓS-PROCESSO: pega o reel MASTER (renderizado
// SEM música: voz + SFX + loudnorm) e mixa a trilha de biblioteca por cima,
// SEM re-encodar o vídeo (-c:v copy — só o áudio re-encoda; segundos, não
// minutos). Assim UM render produz DUAS variantes: a limpa (YouTube, que
// bloqueia música de biblioteca via Content ID) e a com trilha (IG/Threads/
// TikTok, onde música é aceita e melhora o engajamento).
//
// O filtergraph replica o padrão do anim-reel-builder (M-100), o caminho
// ATIVO em produção: música a 0.42 com ducking REAL por sidechain (a voz do
// master é o gatilho), amix sem normalize e loudnorm -14 LUFS no final.
//
// DECISÃO CONSCIENTE (review M-140): este tuning (0.42/sidechain do anim)
// vira o ÚNICO — os caminhos fallback slideshow (0.25) e b-roll (0.18)
// passam a soar com a música mais presente, alinhados ao padrão do animado.
// NOTA: a voz do master já passou por loudnorm no render; o passe final aqui
// re-normaliza voz+música juntas (duplo loudnorm na voz — degradação
// inaudível na prática, validar de ouvido no 1º reel publicado).

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/** Filtergraph do mix (igual ao anim-reel-builder M-100). Exportado PURO
 *  pra teste — o áudio do master ([0:a]) é a voz E o gatilho do ducking. */
export function buildMusicMixFilter(): string {
  return (
    "[0:a]asplit=2[voz][voz_key];" +
    "[1:a]volume=0.42[bg];" +
    "[bg][voz_key]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=350:makeup=1[duck];" +
    "[voz][duck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amixed];" +
    "[amixed]loudnorm=I=-14:TP=-1:LRA=11[aout]"
  );
}

/** Args do ffmpeg (exportado puro pra teste). -c:v copy = zero re-encode de
 *  vídeo; -shortest corta a música loopada na duração do master.
 *
 *  DIRETIVA (review M-140, comprovado empiricamente): o CONTRATO exige que o
 *  master tenha áudio ≈ vídeo em duração. O [aout] termina no EOF do áudio do
 *  master (amix duration=first) e o -shortest então corta o VÍDEO nesse ponto
 *  — um master com vídeo MAIS LONGO que o áudio (ex.: end-card com hold num
 *  builder futuro) teria o final cortado SÓ na variante com música. Os 3
 *  builders atuais produzem A≈V por construção; se criar um builder novo,
 *  preserve esse invariante ou adicione guarda de duração aqui. */
export function buildMusicMixArgs(
  masterPath: string,
  musicPath: string,
  outPath: string
): string[] {
  return [
    "-y",
    "-i",
    masterPath,
    "-stream_loop",
    "-1",
    "-i",
    musicPath,
    "-filter_complex",
    buildMusicMixFilter(),
    "-map",
    "0:v",
    "-map",
    "[aout]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    // review M-140 — moov no início (streaming-friendly): o preview do painel
    // toca sem roundtrips extras. Os builders slideshow/b-roll já usam.
    "-movflags",
    "+faststart",
    outPath,
  ];
}

/**
 * Mixa a trilha no master e devolve o MP4 com música.
 * Lança em falha — o chamador degrada gracioso (todas as redes recebem o
 * master limpo; o post NUNCA deixa de sair por causa da trilha).
 */
export async function mixMusicIntoVideo(
  masterBuffer: Buffer,
  musicBuffer: Buffer,
  jobId: string
): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `musicmix-${jobId}-`));
  try {
    const masterPath = path.join(dir, "master.mp4");
    const musicPath = path.join(dir, "music.mp3");
    const outPath = path.join(dir, "with-music.mp4");
    await fs.writeFile(masterPath, masterBuffer);
    await fs.writeFile(musicPath, musicBuffer);

    // review M-140 — timeout duro: o mix legítimo leva SEGUNDOS (-c:v copy);
    // um ffmpeg travado sem isso consumiria os 900s da task e mataria o
    // attempt em vez de cair na degradação graciosa (master limpo pra todos).
    await execFileAsync(
      ffmpegBin(),
      buildMusicMixArgs(masterPath, musicPath, outPath),
      { maxBuffer: 128 * 1024 * 1024, timeout: 120_000, killSignal: "SIGKILL" }
    );

    const out = await fs.readFile(outPath);
    if (out.length < 10_000) {
      throw new Error(
        `music-mixer: MP4 suspeitosamente pequeno (${out.length}b)`
      );
    }
    return out;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
