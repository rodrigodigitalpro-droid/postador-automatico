// src/media/video-cover.ts
//
// M-196 — CAPA DO REEL EXTRAÍDA DO PRÓPRIO VÍDEO.
//
// CASO REAL (03/08/2026): o fundador abriu o painel com 3 reels agendados e
// nenhum abria na prévia — "não sei se são bons vídeos". Investigação: os MP4
// estavam íntegros no R2 (HTTP 200, 1080x1920, h264+aac), mas `cover_url` era
// NULL nos três. Sem poster, o player do painel mostra um quadro vazio e o
// dono não consegue revisar o que vai publicar.
//
// POR QUE UM MÓDULO NOVO, se já existe `buildReelCover` no talking-head:
// aquela função gera uma capa NOVA com Gemini image (custo por imagem, e o
// kill-switch está desligado desde o M-187) e é privada da task dela. Para o
// tweet-reel do radar isso seria errado em dois níveis — custaria dinheiro,
// contra a regra de custo ZERO, e mostraria uma imagem que não corresponde ao
// vídeo. Um frame do próprio material é grátis, honesto e é o que o Instagram
// espera como capa.
//
// ONDE O FRAME É PEGO: não no instante 0. O primeiro frame costuma ser fade-in,
// tela preta ou logo. Pegamos a ~15% da duração (com piso de 0,5s), que já
// pegou o conteúdo e ainda representa a abertura.
//
// Fase 14 (3c) — quem sabe onde está o melhor quadro passa o instante
// (`atSeconds`): com a abertura no resultado, o reel abre no resultado e a
// capa sai logo depois dele (~0,6 s), não a 15% do vídeo. Sem o instante, a
// regra de sempre.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import ffmpegLib from "fluent-ffmpeg";

/** Fração da duração usada como instante da capa (15% — evita fade-in/preto). */
const COVER_AT_FRACTION = 0.15;
/** Nunca antes disso, mesmo em vídeo curtíssimo. */
const COVER_MIN_SECONDS = 0.5;

/**
 * PURA — instante (em segundos) de onde tirar a capa, dada a duração do vídeo.
 * Exportada para teste: a escolha do instante é a única regra de negócio aqui.
 *
 * Fase 14 (3c) — `atSeconds` (opcional) é o instante pedido por quem chama;
 * vale com o mesmo piso de 0,5 s e só se cair dentro do vídeo. Inválido ou
 * depois do fim: a regra de sempre.
 */
export function coverTimestampFor(
  durationSeconds: number | null | undefined,
  atSeconds?: number | null
): number {
  const dur = Number(durationSeconds);
  const temDuracao = Number.isFinite(dur) && dur > 0;
  if (typeof atSeconds === "number" && Number.isFinite(atSeconds) && atSeconds >= 0) {
    const at = Math.max(COVER_MIN_SECONDS, atSeconds);
    if (!temDuracao || at < dur) return at;
  }
  if (!temDuracao) return COVER_MIN_SECONDS;
  return Math.max(COVER_MIN_SECONDS, dur * COVER_AT_FRACTION);
}

/**
 * Extrai um frame do MP4 e devolve o PNG como Buffer.
 *
 * NUNCA lança: qualquer falha devolve null e o chamador segue sem capa — capa
 * é melhoria de revisão, não pode derrubar a publicação de um reel pronto.
 * Mesma doutrina do `buildReelCover` do talking-head (fallback gracioso).
 *
 * Fase 14 (3c) — `atSeconds` opcional: o instante da capa (coverTimestampFor).
 */
export async function extractCoverFromVideo(
  videoBuffer: Buffer,
  durationSeconds?: number | null,
  atSeconds?: number | null
): Promise<Buffer | null> {
  const id = randomUUID();
  const inPath = join(tmpdir(), `cover-in-${id}.mp4`);
  const outPath = join(tmpdir(), `cover-out-${id}.png`);
  try {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(inPath, videoBuffer);

    const at = coverTimestampFor(durationSeconds, atSeconds);
    await new Promise<void>((resolve, reject) => {
      ffmpegLib(inPath)
        .seekInput(at)
        .frames(1)
        // Sem -q:v: o encoder PNG é lossless e ignora o flag (a primeira
        // versão o passava com um comentário afirmando que "mantém nítido" —
        // era um no-op com justificativa falsa ao lado).
        .output(outPath)
        .on("end", () => resolve())
        .on("error", (err) => reject(new Error(`ffmpeg cover: ${err.message}`)))
        .run();
    });

    const png = await readFile(outPath);
    return png.length > 0 ? png : null;
  } catch (err) {
    console.warn(
      `[video-cover] M-196: capa não extraída (segue sem cover_url) — ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  } finally {
    for (const p of [inPath, outPath]) {
      await unlink(p).catch(() => {});
    }
  }
}
