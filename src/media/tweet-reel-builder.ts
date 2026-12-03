/**
 * tweet-reel-builder.ts — MONTADOR do "reel modo tweet" (M-111).
 *
 * Régua real dos 2 exemplos analisados (referencias/dossies/ig-DaWB0Hcho9X e
 * ig-DaaRInPBTqI): canvas PRETO 1080x1920; um clipe de terceiro LETTERBOXED
 * (largura total, centralizado verticalmente na metade de baixo) com o ÁUDIO
 * ORIGINAL preservado; por cima, o overlay PNG TRANSPARENTE (card de tweet +
 * frase PT-BR) que o generate_image.py (modo tweet_overlay) renderizou.
 *
 * O v.redd.it do Reddit entrega VÍDEO e ÁUDIO em faixas DASH SEPARADAS — por
 * isso `audioPath` é opcional: quando presente, o áudio vem dele (mux); quando
 * ausente, usamos o áudio embutido no próprio vídeo (YouTube/mp4 direto). Se o
 * vídeo não tiver faixa de áudio nenhuma, o reel sai MUDO (nunca quebra) — o
 * ffmpeg é montado com um ramo sem áudio nesse caso.
 *
 * Contrato: devolve o Buffer do MP4 (H.264/AAC, yuv420p, 1080x1920). LANÇA em
 * qualquer falha (ffmpeg ausente, clipe corrompido) — o caller (assemble-tweet-
 * reel) decide o fallback (marca o candidato 'failed', nunca derruba o cron).
 *
 * Espelha os padrões do anim-reel-builder: ffmpegBin() por env, maxBuffer
 * generoso, dir temp isolado com cleanup no finally.
 *
 * Fase 14 (3a) — com a geometria v2 (`geometria`, de tweet-reel-layout.ts) o
 * vídeo vai para o retângulo que ela calculou (logo abaixo do título) e a
 * legenda e o card final saem nas faixas dela. Sem a geometria, o comando é o
 * de antes, byte a byte.
 *
 * Fase 14 (3c) — com o pedido de abertura no resultado (`abertura`, de
 * tweet-reel-abertura.ts) o reel pode começar no quadro do resultado: `-ss`
 * antes do `-i` do vídeo e do áudio separado, legenda e card final no mesmo
 * deslocamento, e o FIM é o de sempre. Sem o pedido, o comando é o de antes.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { captionFontClause } from "./video-builder.js";
import { buildSubtitleDrawtext, type SubtitleCue } from "./tweet-reel-subtitles.js";
import { buildEndCardDrawtext } from "./tweet-reel-end-card.js";
import type { LayoutV2 } from "./tweet-reel-layout.js";
import {
  decidirAbertura,
  deslocarTelas,
  type AberturaDecidida,
  type PedidoDeAbertura,
} from "./tweet-reel-abertura.js";

const execFileAsync = promisify(execFile);

const W = 1080;
const H = 1920;
/**
 * Teto de duração do reel. HISTÓRICO: o M-111 cortava em 60s ("terceiro deve
 * ser curto") — caso real 19/07: o vídeo da final da copa saiu INCOMPLETO no
 * ar e o fundador só descobriu assistindo ("o que aconteceu?"). M-164: teto
 * agora é o limite REAL das redes do fan-out (Threads = 300s, a mais
 * restritiva; IG aceita mais), configurável por env, e o corte — quando
 * inevitável — vira AVISO no card antes da aprovação, nunca surpresa no ar.
 */
export function maxSeconds(): number {
  const raw = Number(process.env.TWEET_REEL_MAX_SECONDS);
  return Number.isFinite(raw) && raw >= 15 ? Math.floor(raw) : 300;
}

/**
 * M-196 — PISO de duração. Havia teto (M-164) e nenhum piso: um clipe de 4s
 * virava "reel" com o card de tweet ocupando metade da tela e quase nenhum
 * conteúdo — queimava slot da agenda e compute do Trigger (recurso escasso)
 * por um post que ninguém assiste. Abaixo do piso a montagem é RECUSADA:
 * "sem material real, não publica" — slot vazio é melhor que post vazio.
 * Piso deliberadamente BAIXO (10s): mata só o inequivocamente inútil, sem
 * secar a fila. A zona cinza (piso → faixa alvo) vira AVISO, não recusa.
 */
export function minSeconds(): number {
  const raw = Number(process.env.TWEET_REEL_MIN_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 10;
}

/**
 * Piso da faixa que a pesquisa do M-141 (outliers de 1M+) mostrou performar:
 * 35-55s. Entre o piso duro e este valor o reel sai, mas o card avisa.
 */
const TARGET_MIN_SECONDS = 35;

/**
 * PURA — o veredito de duração, separado do ffmpeg pra ser testável.
 *
 * `tooShort` RECUSA a montagem; `short` só gera aviso no card. Probe que
 * falhou (null) não produz nenhum dos dois: sem medida não se descarta nem se
 * acusa material que pode estar bom — quem decide é o humano na prévia.
 */
export function judgeDuration(sourceSeconds: number | null): {
  tooShort: boolean;
  short: boolean;
} {
  if (sourceSeconds === null || !Number.isFinite(sourceSeconds)) {
    return { tooShort: false, short: false };
  }
  return {
    tooShort: sourceSeconds < minSeconds(),
    short: sourceSeconds < TARGET_MIN_SECONDS,
  };
}

/** Duração (s) do clipe via ffprobe; null se não sondável (nunca lança). */
async function probeDurationSeconds(videoPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(ffprobeBin(), [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      videoPath,
    ]);
    const secs = Number(stdout.trim());
    return Number.isFinite(secs) && secs > 0 ? secs : null;
  } catch {
    return null;
  }
}

/** Resultado da montagem (M-164): o chamador avisa o humano quando cortou. */
export interface TweetReelResult {
  buffer: Buffer;
  /** Duração do clipe FONTE em segundos (null se o probe falhou). */
  sourceSeconds: number | null;
  /** true = o fonte excede o teto e o reel saiu cortado. */
  trimmed: boolean;
  /** O teto aplicado (segundos). */
  maxSeconds: number;
  /**
   * M-196 — true = o reel saiu abaixo da faixa de 35-55s do M-141. Não impede
   * a publicação (só o piso duro impede); vira aviso no card pendente.
   * Fase 14 (3c) — com a abertura no resultado, vale a duração do reel cortado.
   */
  short: boolean;
  /**
   * Fase 14 (3c) — o que o montador decidiu sobre a abertura no resultado. Só
   * existe quando o pedido veio (`abertura` nos parâmetros); com `corta`, o
   * reel começa `startAt` segundos depois do início do clipe e dura esse tanto
   * a menos (duracaoDoReel).
   */
  abertura?: AberturaDecidida;
}

function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || "ffprobe";
}

/** Fase 14 (3c) — segundos com até 3 casas, sem notação científica (vão para o -ss e o -t). */
function segundos(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

export interface BuildTweetReelParams {
  /** Clipe de terceiro (mp4 já baixado localmente). */
  videoPath: string;
  /**
   * Faixa de ÁUDIO separada (DASH do v.redd.it), já baixada. Opcional: ausente →
   * usa o áudio embutido no próprio `videoPath` (ou fica mudo se não houver).
   */
  audioPath?: string | null;
  /** Overlay PNG RGBA TRANSPARENTE 1080x1920 (card de tweet + frase). */
  overlayPng: Buffer;
  /** Id do job (nome do dir temp). */
  jobId: string;
  /**
   * M-235 — telas de legenda PT-BR da fala (prepareTweetReelSubtitles).
   * Ausente/vazio = reel sem legenda, idêntico ao de antes.
   */
  subtitles?: SubtitleCue[] | null;
  /**
   * M-237 — pergunta FECHADA do card final (endCardQuestionFromCaption, só com
   * TWEET_REEL_END_CARD on). Ausente/null = reel idêntico ao de antes.
   */
  endCardQuestion?: string | null;
  /**
   * Fase 14 (3a) — geometria v2 (geometriaDoTweetReel: flag TWEET_REEL_LAYOUT=v2
   * e conta do dono). As telas de legenda já devem vir quebradas no teto dela
   * (legenda.maxChars). Ausente/null = reel idêntico ao de antes.
   */
  geometria?: LayoutV2 | null;
  /**
   * Fase 14 (3c) — pedido de abertura no resultado (flag TWEET_REEL_COLD_OPEN=on,
   * só a fila automática do dono): o quadro do resultado da conferência visual
   * e os trechos de fala do detector. O montador decide com a duração sondada
   * do clipe (decidirAbertura). As telas de legenda vêm em segundos do clipe;
   * o deslocamento é feito aqui. Ausente/null = reel idêntico ao de antes.
   */
  abertura?: PedidoDeAbertura | null;
}

/**
 * Descobre se um arquivo de mídia tem faixa de áudio (via ffprobe). Best-effort:
 * em qualquer falha do probe assume que NÃO tem (o ramo mudo é sempre seguro).
 */
async function hasAudioStream(filePath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin(),
      [
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * PURA (M-235) — argumentos do ffmpeg da montagem, separados do I/O pra serem
 * testáveis. `subtitlesFilter` vazio/ausente produz EXATAMENTE o comando de
 * antes do M-235 (flag TWEET_REEL_SUBTITLES off = byte a byte o mesmo reel);
 * presente, os drawtext da legenda entram DEPOIS do overlay do card (por cima
 * do vídeo, nunca por baixo do PNG).
 *
 * Fase 14 (3c) — `startAt` (s) põe `-ss` antes do `-i` do vídeo e do `-i` do
 * áudio separado (o ffmpeg busca nas duas entradas e o tempo do reel recomeça
 * em 0; o filtro não muda) e desconta o mesmo tanto do teto `-t`: o reel vai
 * de `startAt` até o mesmo ponto do clipe em que terminava antes — o fim nunca
 * é cortado (M-164). Ausente, 0, inválido ou além do teto = comando de antes.
 */
export function buildTweetReelArgs(opts: {
  videoPath: string;
  audioPath?: string | null;
  overlayPath: string;
  out: string;
  hasEmbeddedAudio: boolean;
  maxSeconds: number;
  subtitlesFilter?: string | null;
  /** M-237 — drawtext do card final; vazio/ausente = comando de antes. */
  endCardFilter?: string | null;
  /** Fase 14 (3a) — geometria v2; ausente/null = comando de antes. */
  geometria?: LayoutV2 | null;
  /** Fase 14 (3c) — onde o reel começa no clipe (s); ausente/0 = comando de antes. */
  startAt?: number | null;
}): string[] {
  const { videoPath, audioPath, overlayPath, out, hasEmbeddedAudio, maxSeconds } =
    opts;
  // Fase 14 (3c) — só um início dentro do teto muda o comando.
  const startAt =
    typeof opts.startAt === "number" &&
    Number.isFinite(opts.startAt) &&
    opts.startAt > 0 &&
    opts.startAt < maxSeconds
      ? opts.startAt
      : 0;
  const busca = startAt > 0 ? ["-ss", segundos(startAt)] : [];
  // M-237 — o card final entra depois da legenda (por cima dela, se cruzarem).
  const sub =
    (opts.subtitlesFilter ? `,${opts.subtitlesFilter}` : "") +
    (opts.endCardFilter ? `,${opts.endCardFilter}` : "");
  // Fonte do áudio: faixa DASH separada (reddit) se fornecida; senão o áudio
  // embutido no próprio clipe; senão nada (reel mudo — nunca quebra).
  const separateAudio = !!audioPath && audioPath.length > 0;
  const hasAnyAudio = separateAudio || hasEmbeddedAudio;

  // ── Cadeia de vídeo ────────────────────────────────────────────────────
  // 1) canvas PRETO 1080x1920 (color source, com a MESMA duração do clipe);
  // 2) o clipe escalado à LARGURA TOTAL (scale=1080:-2 mantém proporção, -2 =
  //    múltiplo de 2 exigido pelo yuv420p) e sobreposto CENTRALIZADO na
  //    vertical (letterbox — barras pretas em cima/baixo);
  // 3) o overlay PNG transparente por cima de tudo (card + frase).
  // setpts do vídeo fica INTACTO (não acelera/atrasa o clipe).
  const args: string[] = [
    "-y",
    // input 0: canvas preto (loopa; -shortest corta na menor entrada real)
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${W}x${H}:r=30`,
    // input 1: o clipe (vídeo + talvez áudio embutido). Fase 14 (3c) — com a
    // abertura no resultado, a busca vem antes (vale para o áudio embutido).
    ...busca,
    "-i",
    videoPath,
    // input 2: overlay PNG
    "-i",
    overlayPath,
  ];
  // input 3 (opcional): faixa de áudio DASH separada — mesma busca do vídeo.
  if (separateAudio) {
    args.push(...busca, "-i", audioPath!);
  }

  // filter_complex:
  //   [1:v] escala p/ largura total (altura par) → [clip]
  //   [0:v][clip] overlay letterboxed na METADE DE BAIXO → [bg]
  //   [bg][2:v] overlay do PNG (card+frase) por cima → [v]
  //
  // POSIÇÃO do clipe (régua dos 2 exemplos): o card+frase ocupam o terço
  // superior; o clipe entra ABAIXO disso, centralizado no espaço restante. Por
  // isso o clipe é centralizado na região [TOP_RESERVED, H] — nunca sobe pro
  // texto (queixa clássica: a frase encostando no vídeo). `H` e `h` são as
  // alturas do CANVAS e do clipe já escalado (expressões do ffmpeg overlay);
  // TOP_RESERVED reserva o terço superior pro overlay.
  const TOP_RESERVED = Math.round(H * 0.4); // ~768px — fim do terço do texto
  // M-180 — o clipe entra INTEIRO na área disponível (contain), nunca cortado.
  // Caso real 23/07: demo VERTICAL do Omni Flash (fonte 9:16) escalado só pela
  // largura virava 1080x1920 ancorado em y=768 → os 768px finais (a metade
  // comparativa + caixa de prompt) saíam do canvas. force_original_aspect_ratio
  // =decrease limita pela largura OU pela altura disponível (o que apertar
  // primeiro); horizontal 16:9 fica idêntico ao comportamento antigo (1080x608).
  const AVAIL_H = H - TOP_RESERVED; // ~1152px — altura útil abaixo do texto
  // y = TOP_RESERVED + metade do espaço livre abaixo dele, com piso em
  // TOP_RESERVED (defesa: clipe nunca invade o texto). x centraliza clipe
  // vertical (barras laterais pretas — o canvas já é preto).
  const yExpr = `max(${TOP_RESERVED}\\,${TOP_RESERVED}+(${AVAIL_H}-h)/2)`;
  let vfilter =
    `[1:v]scale=${W}:${AVAIL_H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[clip];` +
    `[0:v][clip]overlay=x='(${W}-w)/2':y='${yExpr}':shortest=1[bg];` +
    `[bg][2:v]overlay=x=0:y=0${sub}[v]`;
  if (opts.geometria) {
    // Fase 14 (3a) — o retângulo da geometria v2 (logo abaixo do título; na
    // fonte horizontal, acima da faixa da legenda). O contain continua: se o
    // clipe não tiver o tamanho que a sonda mediu, ele encolhe e fica centrado
    // DENTRO do retângulo — nunca deformado, nunca em cima da legenda.
    const v = opts.geometria.video;
    vfilter =
      `[1:v]scale=${v.largura}:${v.altura}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[clip];` +
      `[0:v][clip]overlay=x='${v.x}+(${v.largura}-w)/2':y='${v.y}+(${v.altura}-h)/2':shortest=1[bg];` +
      `[bg][2:v]overlay=x=0:y=0${sub}[v]`;
  }

  if (hasAnyAudio) {
    // loudnorm no áudio (-14 LUFS/-1 dBTP): sai no MESMO volume competitivo do
    // Reels e sobrevive à recompressão do IG. A faixa vem do input DASH
    // separado (3:a) OU do áudio embutido no clipe (1:a).
    const aIn = separateAudio ? "[3:a]" : "[1:a]";
    const filter = `${vfilter};${aIn}loudnorm=I=-14:TP=-1:LRA=11[aout]`;
    args.push(
      "-filter_complex",
      filter,
      "-map",
      "[v]",
      "-map",
      "[aout]",
      "-c:a",
      "aac",
      "-b:a",
      "192k"
    );
  } else {
    // Sem áudio nenhum: reel MUDO (nunca quebra por falta de faixa).
    args.push("-filter_complex", vfilter, "-map", "[v]");
  }

  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    // M-196 — CAUSA RAIZ do "nenhum dos vídeos abre na prévia" (03/08/2026).
    // Sem faststart o `moov` atom (índice do MP4) fica no FIM do arquivo: o
    // ffprobe local lê tudo e não reclama — foi por isso que o arquivo
    // pareceu íntegro — mas o <video> do navegador, que faz streaming
    // progressivo por HTTP, precisa do moov ANTES dos frames pra começar a
    // tocar. Este era o ÚNICO builder do projeto sem a flag (video-builder e
    // music-mixer já a tinham). Custo: reescrita do índice no fim do encode,
    // milissegundos.
    "-movflags",
    "+faststart",
    // corte LIMPO no teto de duração (protege o maxDuration da task). Fase 14
    // (3c) — com a abertura no resultado, o teto desconta o início: o reel
    // termina no mesmo ponto do clipe de sempre.
    "-t",
    startAt > 0 ? segundos(maxSeconds - startAt) : String(maxSeconds),
    // -shortest: o canvas preto (lavfi) é infinito → termina junto do clipe
    "-shortest",
    out
  );
  return args;
}

/**
 * Monta o reel modo tweet e devolve o MP4 + metadados de corte (M-164).
 * LANÇA em qualquer falha.
 */
export async function buildTweetReel(
  params: BuildTweetReelParams
): Promise<TweetReelResult> {
  const { videoPath, audioPath, overlayPng, jobId, subtitles, endCardQuestion } =
    params;
  // Fase 14 (3a) — null = geometria v1 (o reel de antes).
  const geometria = params.geometria ?? null;
  const MAX_SECONDS = maxSeconds();
  const MIN_SECONDS = minSeconds();
  const sourceSeconds = await probeDurationSeconds(videoPath);

  if (!overlayPng || overlayPng.length === 0) {
    throw new Error("tweet-reel: overlay PNG vazio");
  }

  // M-196 — recusa ANTES do ffmpeg de montagem (o passo caro).
  const duration = judgeDuration(sourceSeconds);
  if (duration.tooShort) {
    throw new Error(
      `tweet-reel: clipe curto demais (${(sourceSeconds ?? 0).toFixed(
        1
      )}s < piso de ${MIN_SECONDS}s) — não vira reel`
    );
  }

  // Fase 14 (3c) — abertura no resultado: com o pedido, decide onde o reel
  // começa (nunca abaixo do piso, nunca cortando o fim). Sem o pedido, 0.
  const abertura = params.abertura
    ? decidirAbertura(params.abertura, {
        duracaoDaFonte: sourceSeconds,
        maxSeconds: MAX_SECONDS,
        minSeconds: MIN_SECONDS,
      })
    : null;
  const startAt = abertura?.corta ? abertura.startAt : 0;

  const dir = path.join(os.tmpdir(), `tweetreel-${jobId}`);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });

  try {
    const overlayPath = path.join(dir, "overlay.png");
    await fs.writeFile(overlayPath, overlayPng);
    const out = path.join(dir, "tweet_reel.mp4");

    // Fonte do áudio: faixa DASH separada (reddit) se fornecida; senão o áudio
    // embutido no próprio clipe; senão nada (reel mudo — nunca quebra).
    const separateAudio = !!audioPath && audioPath.length > 0;
    const hasEmbeddedAudio = separateAudio
      ? false
      : await hasAudioStream(videoPath);
    // M-235 — legenda PT-BR da fala (só quando o caller mandou telas).
    // Fase 14 (3a) — com a geometria v2, na faixa dela (abaixo do vídeo).
    // Fase 14 (3c) — com a abertura no resultado, as telas voltam `startAt`
    // segundos (a que ficaria antes do novo início some). Revisão do 3c — a
    // que atravessa o início sem fala medida depois do corte também some.
    const telas =
      startAt > 0 && subtitles
        ? deslocarTelas(subtitles, startAt, params.abertura?.trechosDoDetector)
        : subtitles;
    const subtitlesFilter =
      telas && telas.length > 0
        ? buildSubtitleDrawtext(telas, captionFontClause(), geometria?.legenda)
        : "";
    // M-237 — card final com a pergunta da legenda. A duração do reel é a do
    // fonte limitada ao teto; probe null → sem card (sem medida não há como
    // ancorar os últimos 2 s). Duração do reel inalterada (+0 s).
    // Fase 14 (3c) — menos o início da abertura: o card segue no fim do clipe.
    const reelSeconds =
      sourceSeconds === null ? null : Math.min(sourceSeconds, MAX_SECONDS) - startAt;
    const endCardFilter = endCardQuestion
      ? buildEndCardDrawtext(
          endCardQuestion,
          reelSeconds,
          captionFontClause(),
          geometria?.cardFinal
        )
      : "";
    const args = buildTweetReelArgs({
      videoPath,
      audioPath,
      overlayPath,
      out,
      hasEmbeddedAudio,
      maxSeconds: MAX_SECONDS,
      subtitlesFilter,
      endCardFilter,
      geometria,
      startAt,
    });

    await execFileAsync(ffmpegBin(), args, { maxBuffer: 256 * 1024 * 1024 });

    const buffer = await fs.readFile(out);
    if (buffer.length < 10_000) {
      throw new Error(
        `tweet-reel: MP4 suspeitosamente pequeno (${buffer.length}b)`
      );
    }
    return {
      buffer,
      sourceSeconds,
      // Margem de 1s: variação de probe/keyframe não vira falso aviso.
      trimmed: sourceSeconds !== null && sourceSeconds > MAX_SECONDS + 1,
      maxSeconds: MAX_SECONDS,
      // Só é "curto" com medida real — probe null não gera aviso especulativo.
      // Fase 14 (3c) — com a abertura no resultado, a medida é a do reel cortado.
      short: startAt > 0 ? judgeDuration(reelSeconds).short : duration.short,
      ...(abertura ? { abertura } : {}),
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
