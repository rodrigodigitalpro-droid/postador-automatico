/**
 * media-probe.ts — Fase 14 (2b): SONDA DE MÍDIA (ffprobe) num lugar só.
 *
 * Uma chamada ao ffprobe devolve o que a montagem do tweet-reel precisa saber
 * do clipe antes de gastar ffmpeg nele: duração, largura, altura, rotação e se
 * há faixa de áudio.
 *
 * O ÁUDIO TEM TRÊS ESTADOS, e é por isso que este módulo existe:
 *   • "sim"  — há pelo menos uma faixa de áudio;
 *   • "nao"  — o ffprobe leu o arquivo e não há faixa de áudio;
 *   • "erro" — o ffprobe não conseguiu ler: NÃO SABEMOS.
 * O hasAudioStream do tweet-reel-builder junta "nao" e "erro" num `false`. Serve
 * para escolher o ramo mudo do ffmpeg, mas não para decidir se um reel pode ir
 * ao ar sem legenda: "não tem faixa" libera, "não sei" não diz nada (ver a
 * matriz em speech-check.ts — "áudio existe e a extração falhou" segura o reel).
 *
 * parseFfprobeJson e displaySize são PURAS (testadas com a saída real do
 * ffprobe); probeMedia faz o I/O e NUNCA lança.
 */
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

/** Há faixa de áudio? "erro" = o ffprobe falhou e não dá para saber. */
export type AudioPresence = "sim" | "nao" | "erro";

export interface MediaProbe {
  /** Duração em segundos (do contêiner; na falta, a da faixa mais longa). null = desconhecida. */
  durationSeconds: number | null;
  /** Largura CODIFICADA da 1ª faixa de vídeo (antes da rotação). null = sem vídeo. */
  width: number | null;
  /** Altura CODIFICADA da 1ª faixa de vídeo (antes da rotação). null = sem vídeo. */
  height: number | null;
  /**
   * Rotação de exibição em graus, sentido horário (convenção da tag `rotate`):
   * com 90 ou 270 o player — e o ffmpeg, que gira sozinho ao decodificar —
   * mostra o vídeo com largura e altura trocadas (ver displaySize).
   */
  rotation: 0 | 90 | 180 | 270;
  audio: AudioPresence;
}

/** Sonda que falhou: nada se sabe do arquivo. */
const PROBE_ERRO: MediaProbe = {
  durationSeconds: null,
  width: null,
  height: null,
  rotation: 0,
  audio: "erro",
};

function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || "ffprobe";
}

/** Número finito e positivo, vindo como número ou texto ("82.944000"); senão null. */
function positivo(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Graus (qualquer sinal, qualquer volta) → 0, 90, 180 ou 270. */
function quartoDeVolta(graus: number): MediaProbe["rotation"] {
  const q = ((Math.round(graus / 90) % 4) + 4) % 4;
  return ([0, 90, 180, 270] as const)[q];
}

type Faixa = Record<string, unknown>;

/**
 * Rotação da faixa de vídeo. O ffmpeg atual entrega a matriz de exibição em
 * `side_data_list[].rotation`, em graus ANTI-horários (por isso o sinal
 * trocado); arquivos e versões antigas trazem a tag `rotate`, já em graus
 * horários. A matriz tem precedência.
 */
function rotacaoDaFaixa(faixa: Faixa): MediaProbe["rotation"] {
  const lados = faixa.side_data_list;
  if (Array.isArray(lados)) {
    for (const lado of lados) {
      const r = (lado as Faixa | null)?.rotation;
      const n = typeof r === "number" ? r : typeof r === "string" ? Number(r) : NaN;
      if (Number.isFinite(n)) return quartoDeVolta(-n);
    }
  }
  const tag = (faixa.tags as Faixa | undefined)?.rotate;
  const n = typeof tag === "number" ? tag : typeof tag === "string" ? Number(tag) : NaN;
  return Number.isFinite(n) ? quartoDeVolta(n) : 0;
}

/**
 * PURA — interpreta a saída de
 * `ffprobe -print_format json -show_format -show_streams`.
 *
 * Saída ilegível ou sem a lista de faixas → sonda de erro (áudio "erro").
 * Capa embutida (attached_pic, comum em .m4a/.mp3) não conta como vídeo.
 */
export function parseFfprobeJson(stdout: string): MediaProbe {
  let dados: unknown;
  try {
    dados = JSON.parse(stdout);
  } catch {
    return { ...PROBE_ERRO };
  }
  const faixasCruas = (dados as { streams?: unknown } | null)?.streams;
  if (!Array.isArray(faixasCruas)) return { ...PROBE_ERRO };
  const faixas = faixasCruas.filter(
    (f): f is Faixa => typeof f === "object" && f !== null
  );

  const video = faixas.find(
    (f) =>
      f.codec_type === "video" &&
      (f.disposition as Faixa | undefined)?.attached_pic !== 1
  );
  const temAudio = faixas.some((f) => f.codec_type === "audio");

  const doConteiner = positivo(
    ((dados as { format?: unknown }).format as Faixa | undefined)?.duration
  );
  const dasFaixas = faixas
    .map((f) => positivo(f.duration))
    .filter((d): d is number => d !== null);
  const durationSeconds =
    doConteiner ?? (dasFaixas.length > 0 ? Math.max(...dasFaixas) : null);

  return {
    durationSeconds,
    width: video ? positivo(video.width) : null,
    height: video ? positivo(video.height) : null,
    rotation: video ? rotacaoDaFaixa(video) : 0,
    audio: temAudio ? "sim" : "nao",
  };
}

/**
 * PURA — largura e altura como o vídeo é EXIBIDO (troca os lados quando a
 * rotação é de 90 ou 270 graus). null quando a sonda não achou vídeo.
 */
export function displaySize(
  probe: Pick<MediaProbe, "width" | "height" | "rotation">
): { width: number; height: number } | null {
  if (probe.width === null || probe.height === null) return null;
  const deitado = probe.rotation === 90 || probe.rotation === 270;
  return deitado
    ? { width: probe.height, height: probe.width }
    : { width: probe.width, height: probe.height };
}

/**
 * Sonda um arquivo de mídia com o ffprobe. NUNCA lança: qualquer falha
 * (binário ausente, arquivo ilegível, tempo esgotado) devolve a sonda de erro
 * — o chamador vê `audio: "erro"` e trata como "não sei".
 */
export async function probeMedia(filePath: string): Promise<MediaProbe> {
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin(),
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { maxBuffer: 8 * 1024 * 1024, timeout: 30_000 }
    );
    return parseFfprobeJson(stdout);
  } catch {
    return { ...PROBE_ERRO };
  }
}
