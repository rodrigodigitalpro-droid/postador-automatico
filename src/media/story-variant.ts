// src/media/story-variant.ts
//
// M-204 — VARIANTE DE STORY PARA REEL ACIMA DE 60 SEGUNDOS.
//
// CASO REAL (09/08/2026): o fundador perguntou por que uma publicação do
// Instagram tinha saído sem Story. O alvo `instagram_story` estava lá (o M-199
// funcionou) mas falhou com "Container de Story ... falhou com status: ERROR".
// Baixei os três reels do dia e comparei com ffprobe: idênticos em codec,
// resolução, fps e áudio — só a DURAÇÃO diferia. O que falhou tinha 66,97s;
// os que publicaram, 28,9s e 15,9s.
//
// O limite oficial do Story é 60s ("60 seconds maximum, 3 seconds minimum" na
// referência do POST /{ig-user-id}/media, verificada em 09/08/2026); Reels vai
// a 15min. O MESMO arquivo passa como Reel e é recusado como Story.
//
// ── O QUE TORNA ESTE BUG CONSTRANGEDOR ────────────────────────────────────
// O M-199 JÁ SABIA DISSO. Criou `STORY_MAX_SECONDS = 60`, escreveu o guard em
// multi-publisher.ts e um teste. E então documentou, em publish-approved-core:
//   "Ausente = publica e deixa a API decidir: não existe coluna pra isso hoje
//    e criar uma custaria migration para um caso que quase não ocorre (os
//    reels medidos ficam entre 32s e 55s)."
// A coluna nunca foi criada, `pub.durationSeconds` é sempre undefined, e o
// `if (dur !== null && ...)` NUNCA foi verdadeiro uma vez sequer. O guard era
// decoração. E a premissa estava errada: medindo o histórico real, os reels
// vão de 10s a 93s e ~1 em 4 estoura o teto.
// O teste passava porque testava a constante e durações abaixo de 60 — nunca
// o caminho real (duração ausente). Ver a doutrina do M-199b: regra que não
// falha quando violada é decoração.
//
// ── POR QUE CORTAR EM VEZ DE PULAR ────────────────────────────────────────
// Mandato do fundador (09/08): "pode deixar como padrão pra cortar o reel em
// 59s caso necessário" + "não tem como deixar uma CTA junto ao story cortado
// como 'assista ao reel completo no feed'?".
//
// A pergunta anterior dele foi se dava para publicar aquele Story que leva ao
// Reel num toque. NÃO DÁ pela API: os únicos parâmetros de STORIES são
// image_url, video_url, media_type, user_tags, access_token e upload_type —
// não existe media_id nem sticker de link. Aquilo é ação da interface do app.
// A CTA queimada é o substituto honesto: diz onde o resto está, sem prometer
// link que não existe (doutrina de CTA honesta do M-71/M-160).
//
// ── O LAYOUT FOI CORRIGIDO OLHANDO OS FRAMES, NÃO O COMANDO ───────────────
// Duas tentativas foram reprovadas antes desta, e as duas "pareciam certas" no
// ffmpeg:
//   1ª — CTA sobreposta ao vídeo: caiu em cima da legenda queimada do reel;
//   2ª — faixa semitransparente mais alta: cortava a legenda ao meio e ainda
//        caía na zona que a UI do Instagram cobre ("Enviar mensagem").
// A versão final ENCOLHE o vídeo para abrir faixa própria, e mantém tudo entre
// os 250px do topo e os 250px da base que o Instagram reserva para a UI dele.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import ffmpegLib from "fluent-ffmpeg";

/**
 * Teto de duração do Story (Meta). Duplicar a constante de multi-publisher.ts
 * seria criar duas verdades — importamos de lá, que é onde o guard vive.
 */
export { STORY_MAX_SECONDS } from "../publish/multi-publisher.js";
import { STORY_MAX_SECONDS as TETO } from "../publish/multi-publisher.js";

/**
 * Alvo do corte. 59s e não 60: a duração que o ffmpeg entrega tem fração de
 * frame de folga e o teto da Meta é inclusive-exclusivo na prática — cortar
 * exatamente em 60,000 já devolveu container ERROR em relatos. 1s de margem
 * custa nada e tira a chance de perder o Story por arredondamento.
 */
export const STORY_TRIM_SECONDS = 59;

/** Texto da chamada queimada no rodapé. Aprovado pelo fundador em 09/08. */
export const STORY_CTA_TEXT = "ASSISTA AO REEL COMPLETO NO FEED";

/** Geometria do quadro do Story (a mesma do reel). */
const W = 1080;
const H = 1920;
/**
 * Área que a UI do Instagram cobre em cima e embaixo. Nada legível pode
 * cair aqui — foi o erro da 2ª tentativa.
 */
const SAFE_MARGIN = 250;
/** Vídeo encolhido para abrir a faixa da CTA sem sobrepor nada. */
const VIDEO_W = 810;
const VIDEO_H = 1440;
const VIDEO_TOP = 100;
/** Fundo da moldura — mesmo tom do tema Nebula do painel. */
const BG = "0x0B0B14";

/**
 * PURA — este vídeo precisa de variante de Story?
 *
 * `null`/indefinido devolve false DE PROPÓSITO: sem duração conhecida não dá
 * para afirmar que estoura, e gerar variante à toa gastaria compute e storage.
 * O guard do publish continua sendo a rede de segurança para esse caso.
 */
export function needsStoryVariant(durationSeconds: number | null | undefined): boolean {
  const d = Number(durationSeconds);
  if (!Number.isFinite(d) || d <= 0) return false;
  return d > TETO;
}

/** PURA — o filtro de vídeo do ffmpeg. Exportada porque o layout É a regra. */
export function buildStoryFilter(fontPath: string | null, handle?: string | null): string {
  const partes = [
    `scale=${VIDEO_W}:${VIDEO_H}`,
    `pad=${W}:${H}:${(W - VIDEO_W) / 2}:${VIDEO_TOP}:${BG}`,
  ];
  // Sem fonte não dá para escrever: melhor um Story cortado SEM CTA do que
  // nenhum Story. O texto é o acréscimo; o corte é o que salva a publicação.
  if (fontPath) {
    const f = ffEscape(fontPath);
    partes.push(
      `drawtext=fontfile='${f}':text='${ffEscape(STORY_CTA_TEXT)}':` +
        `fontcolor=white:fontsize=38:x=(w-text_w)/2:y=1600`
    );
    if (handle) {
      partes.push(
        `drawtext=fontfile='${f}':text='${ffEscape(handle)}':` +
          `fontcolor=0x7A7A8C:fontsize=30:x=(w-text_w)/2:y=1655`
      );
    }
  }
  return partes.join(",");
}

/**
 * Escapa o que o parser de filtro do ffmpeg trata como sintaxe. Sem isso um
 * handle com ':' ou um caminho com ':' no Windows (C:\...) quebra o filtro
 * inteiro — e o erro vem como "Invalid argument", que não aponta a causa.
 */
function ffEscape(s: string): string {
  return s.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

/**
 * Onde as fontes .ttf ficam (empacotadas no deploy via additionalFiles).
 * MESMOS candidatos do `embeddedFontsCss` de reel-template.ts — se um dia o
 * empacotamento mudar, os dois têm de mudar juntos. Sem `import.meta` de
 * propósito: o build do motor sai como CommonJS e o tsc recusa (TS1470).
 */
function resolveFontPath(): string | null {
  const candidatos = [
    join(process.cwd(), "src", "python", "fonts"),
    join(process.cwd(), "python", "fonts"),
    join(process.cwd(), "fonts"),
  ];
  for (const dir of candidatos) {
    const p = join(dir, "Inter-Bold.ttf");
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * Corta o reel em {@link STORY_TRIM_SECONDS} e queima a CTA no rodapé.
 *
 * NUNCA lança — mesma doutrina do M-196 (`extractCoverFromVideo`): falha
 * devolve null, o chamador segue, e o guard de 60s do publish impede que o
 * vídeo longo vá para a Meta assim mesmo. Story é acréscimo; não pode
 * derrubar um reel pronto que já vai para cinco redes.
 *
 * @param videoBuffer  o MP4 do reel montado
 * @param handle       @ da conta, escrito abaixo da CTA (opcional)
 */
export async function buildStoryVariant(
  videoBuffer: Buffer,
  handle?: string | null
): Promise<Buffer | null> {
  const id = randomUUID();
  const inPath = join(tmpdir(), `story-in-${id}.mp4`);
  const outPath = join(tmpdir(), `story-out-${id}.mp4`);
  try {
    await writeFile(inPath, videoBuffer);
    const fonte = resolveFontPath();
    if (!fonte) {
      console.warn(
        "[story-variant] M-204: Inter-Bold.ttf não encontrada — Story sai cortado, sem CTA"
      );
    }

    await new Promise<void>((resolve, reject) => {
      ffmpegLib(inPath)
        .duration(STORY_TRIM_SECONDS)
        .videoFilters(buildStoryFilter(fonte, handle))
        // A CTA obriga a recodificar o vídeo (drawtext não sobrevive a
        // -c copy). O áudio é copiado — não há motivo para recodificar.
        // Medido em 09/08: ~32s para um reel de 67s. Roda em ~1 post de 4.
        .videoCodec("libx264")
        .outputOptions(["-preset", "veryfast", "-crf", "23", "-movflags", "+faststart"])
        .audioCodec("copy")
        .output(outPath)
        .on("end", () => resolve())
        .on("error", (err) => reject(new Error(`ffmpeg story: ${err.message}`)))
        .run();
    });

    const mp4 = await readFile(outPath);
    return mp4.length > 0 ? mp4 : null;
  } catch (err) {
    console.warn(
      `[story-variant] M-204: variante de Story não gerada (o Story será pulado) — ${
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
