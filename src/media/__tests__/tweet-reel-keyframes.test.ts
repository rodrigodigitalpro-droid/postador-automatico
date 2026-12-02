// src/media/__tests__/tweet-reel-keyframes.test.ts
//
// Fase 14 (2c) — QUADROS-CHAVE do clipe do radar (tweet-reel-keyframes.ts) e a
// conferência ponta a ponta (conferirClipeDoRadar).
//
// O que este arquivo trava:
//   • o comando do ffmpeg: só keyframes, até 8 quadros de 768 px, com teto do
//     reel e o tempo de cada quadro (showinfo);
//   • o 2º passe (quadro a quadro, por tempo) quando o 1º devolve pouco;
//   • NUNCA lança, e todo processo tem teto de tempo (a montagem é large-1x);
//   • o que a conferência conclui: sem quadros e sem veredito se repetem a cada
//     rodada; só a chamada que falhou é passageira.
//
// Nenhum binário roda aqui (o CI só instala Pillow): o ffmpeg é injetado ou o
// child_process é simulado. A prova com ffmpeg e Gemini de verdade é o backtest
// de scripts/backtest-clip-check.mjs.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

type Retorno = (err: Error | null, saida?: { stdout: string; stderr: string }) => void;
type Chamada = [bin: string, args: string[], opcoes: Record<string, unknown>, cb: Retorno];

// ---- vi.hoisted: o mock ANTES do hoisting de vi.mock ----
const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }));
vi.mock("child_process", () => ({ execFile }));

// Importar DEPOIS do mock: os módulos fazem promisify(execFile) ao carregar.
import {
  buildKeyframeArgs,
  buildSeekFrameArgs,
  conferirClipeDoRadar,
  extractClipKeyframes,
  keyframeSpanSeconds,
  keyframeStepSeconds,
  parseShowinfoTimes,
  KEYFRAME_DEFAULT_STEP_SECONDS,
  KEYFRAME_MAX,
  KEYFRAME_MIN_OK,
  KEYFRAME_PASS_TIMEOUT_MS,
  KEYFRAME_SEEK_TIMEOUT_MS,
  KEYFRAME_SIDE,
  KEYFRAME_TOTAL_BUDGET_MS,
  type ClipKeyframes,
  type RodarFfmpeg,
} from "../tweet-reel-keyframes.js";
import { frameTimestamps } from "../reel-frames.js";
import type { MediaProbe } from "../media-probe.js";
import type { RadarClipReview, RadarClipReviewResult } from "../../generation/visual-qa.js";

/** Sonda de um clipe do X: 59 s, 1080p, com áudio. */
const SONDA: MediaProbe = {
  durationSeconds: 59.157,
  width: 1920,
  height: 1080,
  rotation: 0,
  audio: "sim",
};
const sondar = async () => SONDA;

/**
 * Recorte do stderr REAL do ffmpeg 8.0.1 no passe dos keyframes (clipe de 59 s
 * do X): a configuração do filtro, uma linha por quadro com `pts_time` e as
 * linhas de dados extras que o showinfo imprime entre elas.
 */
const linhaDoShowinfo = (n: number, t: number | string) =>
  `[Parsed_showinfo_1 @ 000002707ea4a700] n:   ${n} pts:${Number(t) * 9_000_000} pts_time:${t}       duration: 300000 duration_time:0.0333333 fmt:yuv420p cl:left sar:1/1 s:1920x1080 i:P iskey:1 type:I checksum:BBE676A7`;
const stderrDoFfmpeg = (tempos: Array<number | string>) =>
  [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clipe.mp4':",
    "  Duration: 00:00:59.16, start: 0.000000, bitrate: 6992 kb/s",
    "[Parsed_showinfo_1 @ 000002707ea4a700] config in time_base: 1/9000000, frame_rate: 30/1",
    "[Parsed_showinfo_1 @ 000002707ea4a700] config out time_base: 0/0, frame_rate: 0/0",
    ...tempos.flatMap((t, n) => [
      linhaDoShowinfo(n, t),
      "[Parsed_showinfo_1 @ 000002707ea4a700]   side data - H.26[45] User Data Unregistered SEI message: UUID=dc45e9bd-e6d9-48b7-962c-d820d923eeef",
      "[Parsed_showinfo_1 @ 000002707ea4a700] color_range:unknown color_space:unknown color_primaries:unknown color_trc:unknown",
    ]),
    "frame=    8 fps=0.0 q=5.0 Lsize=N/A time=00:00:57.03 bitrate=N/A speed= 105x",
  ].join("\r\n");

/** Os oito tempos que o X devolve num clipe de 59 s (keyframe a cada 3 s). */
const TEMPOS_DO_X = [0, 3, 12, 21, 30, 39, 48, 57];

const ehPasseDosKeyframes = (args: string[]) => args.includes("-skip_frame");
/** Último argumento do ffmpeg = arquivo (ou padrão) de saída. */
const saidaDe = (args: string[]) => args[args.length - 1];

/** Simula o passe dos keyframes: grava `quantos` JPEGs numerados e devolve o stderr. */
function gravarKeyframes(args: string[], quantos: number, tempos: Array<number | string>) {
  const padrao = saidaDe(args);
  for (let i = 1; i <= quantos; i++) {
    writeFileSync(padrao.replace("%02d", String(i).padStart(2, "0")), `jpeg-k${i}`);
  }
  return { stderr: stderrDoFfmpeg(tempos) };
}

/** ffmpeg injetado: `keyframes` responde o 1º passe e `porTempo` cada quadro do 2º. */
function ffmpegFalso(opts: {
  keyframes?: (args: string[]) => { stderr: string };
  porTempo?: (args: string[], indice: number) => void;
}) {
  const chamadas: Array<{ bin: string; args: string[]; timeoutMs: number }> = [];
  let seeks = 0;
  const rodar: RodarFfmpeg = async (bin, args, opcoes) => {
    chamadas.push({ bin, args, timeoutMs: opcoes.timeoutMs });
    if (ehPasseDosKeyframes(args)) {
      if (!opts.keyframes) throw new Error("passe dos keyframes não esperado");
      return opts.keyframes(args);
    }
    opts.porTempo?.(args, seeks++);
    return { stderr: "" };
  };
  return { rodar, chamadas };
}

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  execFile.mockReset();
  delete process.env.FFMPEG_PATH;
  delete process.env.FFPROBE_PATH;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════════════
// 1. Partes puras
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2c) — trecho e passo dos quadros", () => {
  it("o trecho é a duração do clipe limitada ao teto do reel", () => {
    expect(keyframeSpanSeconds(59.157, 300)).toBe(59.157);
    expect(keyframeSpanSeconds(2400, 300)).toBe(300);
    expect(keyframeSpanSeconds(59.157, 0)).toBe(59.157); // teto inválido não zera o trecho
  });

  it("sem duração conhecida não há trecho", () => {
    for (const d of [null, undefined, 0, -3, NaN, Infinity]) {
      expect(keyframeSpanSeconds(d, 300)).toBeNull();
    }
  });

  it("o passo espalha os quadros que sobram depois da abertura (trecho ÷ 7)", () => {
    expect(keyframeStepSeconds(59.157)).toBeCloseTo(8.451, 3);
    expect(keyframeStepSeconds(300)).toBeCloseTo(42.857, 3);
    expect(keyframeStepSeconds(70, 8)).toBe(10);
  });

  it("sem trecho conhecido vale o passo padrão", () => {
    for (const s of [null, 0, -1, NaN, Infinity]) {
      expect(keyframeStepSeconds(s)).toBe(KEYFRAME_DEFAULT_STEP_SECONDS);
    }
  });

  it("os limites são os da especificação: até 8 quadros de 768 px", () => {
    expect(KEYFRAME_MAX).toBe(8);
    expect(KEYFRAME_SIDE).toBe(768);
  });
});

describe("fase 14 (2c) — comando do passe dos keyframes", () => {
  const args = buildKeyframeArgs({
    src: "/tmp/clipe.mp4",
    outPattern: "/tmp/kf/k_%02d.jpg",
    stepSeconds: 8.4510476,
    maxSeconds: 300,
  });

  it("é o comando inteiro, na ordem (decodifica só keyframes, um ffmpeg, 8 JPEGs)", () => {
    expect(args).toEqual([
      "-hide_banner",
      "-nostdin",
      "-y",
      "-skip_frame",
      "nokey",
      "-t",
      "300",
      "-i",
      "/tmp/clipe.mp4",
      "-an",
      "-sn",
      "-dn",
      "-vf",
      "select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,8.451)+lt(prev_selected_t\\,0.5)*gte(t-prev_selected_t\\,2)'," +
        "showinfo," +
        "scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-fps_mode",
      "vfr",
      "-frames:v",
      "8",
      "-q:v",
      "5",
      "/tmp/kf/k_%02d.jpg",
    ]);
  });

  it("-skip_frame e -t são opções de ENTRADA (vêm antes do -i)", () => {
    expect(args.indexOf("-skip_frame")).toBeLessThan(args.indexOf("-i"));
    expect(args.indexOf("-t")).toBeLessThan(args.indexOf("-i"));
  });

  it("o teto do reel acompanha o parâmetro (o que passa do teto nem é lido)", () => {
    const curto = buildKeyframeArgs({ src: "a", outPattern: "b", stepSeconds: 3, maxSeconds: 90 });
    expect(curto[curto.indexOf("-t") + 1]).toBe("90");
  });

  it("clipe curto: a regra da abertura não espera mais que o passo", () => {
    const vf = buildKeyframeArgs({ src: "a", outPattern: "b", stepSeconds: 1.2, maxSeconds: 300 })[13];
    expect(vf).toContain("gte(t-prev_selected_t\\,1.2)+lt(prev_selected_t\\,0.5)*gte(t-prev_selected_t\\,1.2)");
  });

  it("passo absurdo (zero, negativo) não vira filtro inválido", () => {
    for (const passo of [0, -4]) {
      const vf = buildKeyframeArgs({ src: "a", outPattern: "b", stepSeconds: passo, maxSeconds: 300 })[13];
      expect(vf).toContain("gte(t-prev_selected_t\\,0.1)");
    }
  });

  it("max e lado são configuráveis", () => {
    const a = buildKeyframeArgs({ src: "a", outPattern: "b", stepSeconds: 5, maxSeconds: 60, max: 4, side: 512 });
    expect(a[a.indexOf("-frames:v") + 1]).toBe("4");
    expect(a[13]).toContain("scale=w='min(512,iw)':h='min(512,ih)'");
  });
});

describe("fase 14 (2c) — comando do passe por tempo", () => {
  it("um quadro no instante pedido, com a mesma redução", () => {
    expect(buildSeekFrameArgs({ src: "/tmp/clipe.mp4", atSeconds: 11.0919, out: "/tmp/kf/t_02.jpg" })).toEqual([
      "-hide_banner",
      "-nostdin",
      "-y",
      "-ss",
      "11.092",
      "-i",
      "/tmp/clipe.mp4",
      "-an",
      "-sn",
      "-dn",
      "-frames:v",
      "1",
      "-vf",
      "scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-q:v",
      "5",
      "/tmp/kf/t_02.jpg",
    ]);
  });

  it("instante negativo vira 0", () => {
    const a = buildSeekFrameArgs({ src: "a", atSeconds: -2, out: "b" });
    expect(a[a.indexOf("-ss") + 1]).toBe("0");
  });
});

describe("fase 14 (2c) — tempos do showinfo", () => {
  it("lê o tempo de cada quadro do stderr real do ffmpeg, na ordem", () => {
    expect(parseShowinfoTimes(stderrDoFfmpeg(TEMPOS_DO_X))).toEqual(TEMPOS_DO_X);
  });

  it("tempo fracionado e o espaço depois dos dois-pontos", () => {
    const stderr = [
      linhaDoShowinfo(0, "0.066733"),
      "[Parsed_showinfo_1 @ 0x55d] n:   1 pts:  90090 pts_time: 3.003   duration: 3003",
    ].join("\n");
    expect(parseShowinfoTimes(stderr)).toEqual([0.066733, 3.003]);
  });

  it("ignora as linhas do filtro sem tempo e o resto do log", () => {
    const stderr = [
      "[Parsed_showinfo_1 @ 0x1] config in time_base: 1/9000000, frame_rate: 30/1",
      "[Parsed_showinfo_1 @ 0x1]   side data - H.26[45] User Data Unregistered SEI message",
      "frame=    8 fps=0.0 q=5.0 time=00:00:57.03 pts_time:99 speed= 105x", // não é do showinfo
    ].join("\n");
    expect(parseShowinfoTimes(stderr)).toEqual([]);
  });

  it("tempo negativo (vídeo que começa antes do zero) vira 0; vazio e lixo → lista vazia", () => {
    expect(parseShowinfoTimes("[Parsed_showinfo_1 @ 0x1] n: 0 pts: -3 pts_time:-0.033 duration: 1")).toEqual([0]);
    expect(parseShowinfoTimes("")).toEqual([]);
    expect(parseShowinfoTimes(undefined as unknown as string)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 2. Extração (ffmpeg injetado)
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2c) — extractClipKeyframes: o passe dos keyframes", () => {
  it("devolve os quadros em ordem, cada um com o seu tempo, num ffmpeg só", async () => {
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 8, TEMPOS_DO_X),
    });

    const r = await extractClipKeyframes({
      videoPath: "/tmp/clipe.mp4",
      jobId: "cand-2c",
      maxSeconds: 300,
      sondar,
      rodar,
    });

    expect(r.modo).toBe("keyframes");
    expect(r.frames.map((f) => f.timeSeconds)).toEqual(TEMPOS_DO_X);
    expect(r.frames.map((f) => f.jpeg.toString())).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `jpeg-k${i}`)
    );
    expect(r.sonda).toEqual(SONDA);
    expect(r.ms).toBeGreaterThanOrEqual(0);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].bin).toBe("ffmpeg");
    expect(chamadas[0].timeoutMs).toBe(KEYFRAME_PASS_TIMEOUT_MS);
    expect(chamadas[0].args).toEqual(
      buildKeyframeArgs({
        src: "/tmp/clipe.mp4",
        outPattern: saidaDe(chamadas[0].args),
        stepSeconds: 59.157 / 7,
        maxSeconds: 300,
      })
    );
  });

  it("clipe acima do teto do reel: o passo sai do teto, não da duração", async () => {
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 8, TEMPOS_DO_X),
    });
    await extractClipKeyframes({
      videoPath: "/tmp/longo.mp4",
      jobId: "cand-longo",
      maxSeconds: 300,
      sondar: async () => ({ ...SONDA, durationSeconds: 2400 }),
      rodar,
    });
    const vf = chamadas[0].args[13];
    expect(vf).toContain(`gte(t-prev_selected_t\\,${Math.round((300 / 7) * 1000) / 1000})`);
    expect(chamadas[0].args[chamadas[0].args.indexOf("-t") + 1]).toBe("300");
  });

  it("usa o binário do FFMPEG_PATH", async () => {
    process.env.FFMPEG_PATH = "/usr/bin/ffmpeg";
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 8, TEMPOS_DO_X),
    });
    await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(chamadas[0].bin).toBe("/usr/bin/ffmpeg");
  });

  it("apaga a pasta temporária no fim", async () => {
    let pasta = "";
    const { rodar } = ffmpegFalso({
      keyframes: (args) => {
        pasta = dirname(saidaDe(args));
        return gravarKeyframes(args, 8, TEMPOS_DO_X);
      },
    });
    await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "limpa", maxSeconds: 300, sondar, rodar });
    expect(pasta).toContain("tweetreel-kf-limpa-");
    expect(existsSync(pasta)).toBe(false);
  });

  it("o showinfo informou menos tempos que quadros: o quadro vale, o tempo fica null", async () => {
    const { rodar } = ffmpegFalso({ keyframes: (args) => gravarKeyframes(args, 4, [0, 3]) });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames.map((f) => f.timeSeconds)).toEqual([0, 3, null, null]);
  });

  it("o filtro viu um quadro a mais que o ffmpeg gravou: os tempos casam pela ordem", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 8, [...TEMPOS_DO_X, 66]),
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames.map((f) => f.timeSeconds)).toEqual(TEMPOS_DO_X);
  });

  it("nunca devolve mais que 8 quadros, mesmo com arquivo a mais na pasta", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 11, [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30]),
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames).toHaveLength(8);
  });

  it("JPEG vazio encerra a lista (o ffmpeg numera sem pular)", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: (args) => {
        const saida = gravarKeyframes(args, 5, TEMPOS_DO_X);
        writeFileSync(saidaDe(args).replace("%02d", "04"), "");
        return saida;
      },
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames.map((f) => f.jpeg.toString())).toEqual(["jpeg-k1", "jpeg-k2", "jpeg-k3"]);
  });
});

describe("fase 14 (2c) — extractClipKeyframes: o passe por tempo", () => {
  const gravaQuadro = (args: string[], indice: number) =>
    writeFileSync(saidaDe(args), `jpeg-t${indice + 1}`);

  it(`menos de ${KEYFRAME_MIN_OK} keyframes → busca 8 quadros por tempo, com teto por quadro`, async () => {
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 2, [0, 10]),
      porTempo: gravaQuadro,
    });

    const r = await extractClipKeyframes({ videoPath: "/tmp/gop.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });

    expect(r.modo).toBe("por-tempo");
    expect(r.frames).toHaveLength(8);
    // os instantes são os do reel-frames.ts (meio de 8 fatias iguais do trecho)
    const esperados = frameTimestamps(59.157 * 1000, 8).map((t) => Math.round(t * 1000) / 1000);
    expect(r.frames.map((f) => f.timeSeconds)).toEqual(esperados);
    const seeks = chamadas.slice(1);
    expect(seeks).toHaveLength(8);
    expect(seeks.every((c) => c.timeoutMs === KEYFRAME_SEEK_TIMEOUT_MS)).toBe(true);
    expect(seeks[0].args).toEqual(
      buildSeekFrameArgs({ src: "/tmp/gop.mp4", atSeconds: esperados[0], out: saidaDe(seeks[0].args) })
    );
    expect(seeks.map((c) => c.args[c.args.indexOf("-ss") + 1])).toEqual(esperados.map(String));
  });

  it(`com ${KEYFRAME_MIN_OK} keyframes ou mais o 2º passe não roda`, async () => {
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, KEYFRAME_MIN_OK, [0, 3, 6]),
      porTempo: gravaQuadro,
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.modo).toBe("keyframes");
    expect(r.frames).toHaveLength(KEYFRAME_MIN_OK);
    expect(chamadas).toHaveLength(1);
  });

  it("o passe dos keyframes falha (opção recusada, tempo esgotado) → vale o passe por tempo", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: () => {
        throw new Error("Unrecognized option 'fps_mode'.");
      },
      porTempo: gravaQuadro,
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.modo).toBe("por-tempo");
    expect(r.frames).toHaveLength(8);
  });

  it("quadro que falha é pulado; os outros valem", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 0, []),
      porTempo: (args, indice) => {
        if (indice === 2 || indice === 5) throw new Error("ffmpeg saiu com código 1");
        gravaQuadro(args, indice);
      },
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames.map((f) => f.jpeg.toString())).toEqual(
      [1, 2, 4, 5, 7, 8].map((i) => `jpeg-t${i}`)
    );
  });

  it("o 2º passe só substitui o 1º quando traz MAIS quadros", async () => {
    const { rodar } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 2, [0, 10]),
      porTempo: (args, indice) => {
        if (indice === 0) gravaQuadro(args, indice); // só 1 dos 8 sai
        else throw new Error("falhou");
      },
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.modo).toBe("keyframes");
    expect(r.frames.map((f) => f.timeSeconds)).toEqual([0, 10]);
  });

  it("sem duração (sonda falhou): passo padrão no 1º passe e instantes fixos no 2º", async () => {
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 0, []),
      porTempo: gravaQuadro,
    });
    const r = await extractClipKeyframes({
      videoPath: "/tmp/c.mp4",
      jobId: "j",
      maxSeconds: 300,
      sondar: async () => {
        throw new Error("ffprobe ausente");
      },
      rodar,
    });
    expect(r.sonda.audio).toBe("erro");
    expect(chamadas[0].args[13]).toContain(`gte(t-prev_selected_t\\,${KEYFRAME_DEFAULT_STEP_SECONDS})`);
    expect(r.frames.map((f) => f.timeSeconds)).toEqual([1, 7, 13, 19, 25, 31, 37, 43]);
  });

  it("passado o orçamento total, para de pedir quadros e usa o que já saiu", async () => {
    let agora = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    const { rodar, chamadas } = ffmpegFalso({
      keyframes: (args) => gravarKeyframes(args, 0, []),
      porTempo: (args, indice) => {
        gravaQuadro(args, indice);
        agora += KEYFRAME_TOTAL_BUDGET_MS / 2; // cada quadro "leva" metade do orçamento
      },
    });
    const r = await extractClipKeyframes({ videoPath: "/tmp/lento.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames).toHaveLength(2);
    expect(chamadas).toHaveLength(3); // 1 passe de keyframes + 2 quadros
  });
});

describe("fase 14 (2c) — extractClipKeyframes nunca lança", () => {
  it("ffmpeg ausente nos dois passes → nenhum quadro, com o aviso no log", async () => {
    const rodar: RodarFfmpeg = async () => {
      throw new Error("spawn ffmpeg ENOENT");
    };
    const r = await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    expect(r.frames).toEqual([]);
    expect(r.modo).toBe("nenhum");
    expect(r.sonda).toEqual(SONDA);
    const avisos = vi.mocked(console.warn).mock.calls.map((c) => String(c[0]));
    expect(avisos.some((a) => a.includes("o passe dos keyframes falhou"))).toBe(true);
    expect(avisos.some((a) => a.includes("nenhum quadro saiu do clipe"))).toBe(true);
  });

  it("o motivo da falha é cortado no log (o stderr do ffmpeg pode ser enorme)", async () => {
    const rodar: RodarFfmpeg = async () => {
      throw new Error(`Command failed: ffmpeg\n${"x".repeat(5000)}`);
    };
    await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "j", maxSeconds: 300, sondar, rodar });
    const aviso = String(vi.mocked(console.warn).mock.calls[0][0]);
    expect(aviso.length).toBeLessThan(400);
  });

  it("pasta temporária some mesmo quando tudo falha", async () => {
    const sobras = () => readdirSync(tmpdir()).filter((n) => n.startsWith("tweetreel-kf-falha-"));
    const antes = new Set(sobras());
    const rodar: RodarFfmpeg = async () => {
      throw new Error("falhou");
    };
    await extractClipKeyframes({ videoPath: "/tmp/c.mp4", jobId: "falha", maxSeconds: 300, sondar, rodar });
    expect(sobras().filter((n) => !antes.has(n))).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 3. A borda de verdade: o que o módulo pede ao child_process
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2c) — processos de verdade: teto de tempo em todo ffmpeg", () => {
  /** Roteia o execFile simulado: ffprobe devolve a sonda; ffmpeg grava os quadros. */
  function simular(ffmpeg: (args: string[]) => Error | string) {
    execFile.mockImplementation((...[bin, args, , cb]: Chamada) => {
      if (bin === "ffprobe") {
        return cb(null, {
          stdout: JSON.stringify({
            streams: [
              { codec_type: "video", width: 1920, height: 1080, duration: "59.157" },
              { codec_type: "audio", duration: "59.157" },
            ],
            format: { duration: "59.157" },
          }),
          stderr: "",
        });
      }
      const r = ffmpeg(args);
      return r instanceof Error ? cb(r) : cb(null, { stdout: "", stderr: r });
    });
  }
  const chamadasDo = (bin: string) =>
    (execFile.mock.calls as unknown as Chamada[]).filter((c) => c[0] === bin);

  it("passe dos keyframes: teto de 15 s, saída limitada e sem janela", async () => {
    simular((args) => gravarKeyframes(args, 8, TEMPOS_DO_X).stderr);

    const r = await extractClipKeyframes({ videoPath: "/tmp/clipe.mp4", jobId: "proc", maxSeconds: 300 });

    expect(r.frames.map((f) => f.timeSeconds)).toEqual(TEMPOS_DO_X);
    expect(r.sonda.audio).toBe("sim");
    const [ffmpeg] = chamadasDo("ffmpeg");
    expect(ffmpeg[2]).toMatchObject({
      timeout: KEYFRAME_PASS_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    expect(KEYFRAME_PASS_TIMEOUT_MS).toBe(15_000);
  });

  it("passe por tempo: teto de 8 s em cada quadro", async () => {
    simular((args) => {
      if (ehPasseDosKeyframes(args)) return new Error("Unrecognized option 'fps_mode'.");
      writeFileSync(saidaDe(args), "jpeg");
      return "";
    });

    const r = await extractClipKeyframes({ videoPath: "/tmp/clipe.mp4", jobId: "proc2", maxSeconds: 300 });

    expect(r.modo).toBe("por-tempo");
    const seeks = chamadasDo("ffmpeg").slice(1);
    expect(seeks).toHaveLength(8);
    expect(seeks.every((c) => c[2].timeout === KEYFRAME_SEEK_TIMEOUT_MS)).toBe(true);
    expect(KEYFRAME_SEEK_TIMEOUT_MS).toBe(8_000);
  });

  it("os tetos somados cabem com folga no maxDuration da montagem (900 s)", () => {
    // pior caso: sonda (30 s) + passe dos keyframes + o último quadro pedido no
    // limite do orçamento ainda rodando até o teto dele
    const piorCasoMs = 30_000 + KEYFRAME_TOTAL_BUDGET_MS + KEYFRAME_SEEK_TIMEOUT_MS;
    expect(KEYFRAME_PASS_TIMEOUT_MS).toBeLessThan(KEYFRAME_TOTAL_BUDGET_MS);
    expect(piorCasoMs).toBeLessThan(90_000);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 4. Conferência ponta a ponta
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2c) — conferirClipeDoRadar: do clipe ao que a conferência concluiu", () => {
  const QUADROS: ClipKeyframes = {
    frames: [0, 3, 12, 21].map((t) => ({ timeSeconds: t, jpeg: Buffer.from(`q${t}`) })),
    sonda: SONDA,
    modo: "keyframes",
    ms: 700,
  };
  const REVIEW: RadarClipReview = {
    texto_na_tela: "pouco",
    idioma_do_texto: "en",
    entende_so_pela_imagem: true,
    apelo_visual: 8,
    classe: "demo-visual",
    quadro_do_resultado: 2,
    motivo: "Um carro vermelho numa estrada renderizada em tempo real.",
    modelo: "gemini-2.5-flash",
  };
  const extrair = vi.fn(async () => QUADROS);
  const julgar = vi.fn(async (): Promise<RadarClipReviewResult> => ({ review: REVIEW, motivo: null }));
  const BASE = {
    videoPath: "/tmp/clipe.mp4",
    jobId: "cand-2c",
    maxSeconds: 300,
    titulo: "Sonnet 5.6 built a driving game in the browser",
  };

  beforeEach(() => {
    extrair.mockReset().mockResolvedValue(QUADROS);
    julgar.mockReset().mockResolvedValue({ review: REVIEW, motivo: null });
  });

  it("conferido: devolve o que o juiz viu e o INSTANTE do quadro do resultado", async () => {
    const r = await conferirClipeDoRadar({ ...BASE, extrair, julgar });
    expect(r).toEqual({ kind: "conferido", review: REVIEW, resultadoEmSegundos: 12 });
    expect(extrair).toHaveBeenCalledWith({ videoPath: "/tmp/clipe.mp4", jobId: "cand-2c", maxSeconds: 300 });
    // o título (texto de terceiros) segue como DADO, no campo próprio; sem
    // `umaTentativa` vale a escada do item 2a (flag em "on")
    expect(julgar).toHaveBeenCalledWith(
      QUADROS.frames,
      { titulo: BASE.titulo, temFala: null, temLegenda: null },
      { umaTentativa: false }
    );
  });

  it("umaTentativa (flag em shadow, backtest) chega ao juiz: uma requisição só, sem reserva nem escada", async () => {
    await conferirClipeDoRadar({ ...BASE, umaTentativa: true, extrair, julgar });
    expect(julgar).toHaveBeenCalledTimes(1);
    expect(julgar.mock.calls[0][2]).toEqual({ umaTentativa: true });

    await conferirClipeDoRadar({ ...BASE, umaTentativa: false, extrair, julgar });
    expect(julgar.mock.calls[1][2]).toEqual({ umaTentativa: false });
  });

  it("o juiz não apontou quadro, ou o quadro não tem tempo → instante null", async () => {
    julgar.mockResolvedValue({ review: { ...REVIEW, quadro_do_resultado: null }, motivo: null });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toMatchObject({
      kind: "conferido",
      resultadoEmSegundos: null,
    });

    extrair.mockResolvedValue({
      ...QUADROS,
      frames: QUADROS.frames.map((f) => ({ ...f, timeSeconds: null })),
    });
    julgar.mockResolvedValue({ review: REVIEW, motivo: null });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toMatchObject({
      kind: "conferido",
      resultadoEmSegundos: null,
    });
  });

  it("clipe sem faixa de áudio: o juiz é avisado de que não há fala nem legenda", async () => {
    extrair.mockResolvedValue({ ...QUADROS, sonda: { ...SONDA, audio: "nao" } });
    await conferirClipeDoRadar({ ...BASE, extrair, julgar });
    expect(julgar.mock.calls[0][1]).toMatchObject({ temFala: false, temLegenda: false });
  });

  it("vídeo sem faixa MAS com áudio separado (DASH do Reddit): não afirma que não há fala", async () => {
    extrair.mockResolvedValue({ ...QUADROS, sonda: { ...SONDA, audio: "nao" } });
    await conferirClipeDoRadar({ ...BASE, temAudioSeparado: true, extrair, julgar });
    expect(julgar.mock.calls[0][1]).toMatchObject({ temFala: null, temLegenda: null });
  });

  it("sonda que não soube dizer do áudio: também não afirma nada", async () => {
    extrair.mockResolvedValue({ ...QUADROS, sonda: { ...SONDA, audio: "erro" } });
    await conferirClipeDoRadar({ ...BASE, extrair, julgar });
    expect(julgar.mock.calls[0][1]).toMatchObject({ temFala: null, temLegenda: null });
  });

  it("nenhum quadro → 'sem-quadros', e o juiz nem é chamado", async () => {
    extrair.mockResolvedValue({ ...QUADROS, frames: [], modo: "nenhum" });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({ kind: "sem-quadros" });
    expect(julgar).not.toHaveBeenCalled();
  });

  it("a chamada ao juiz falhou (API, teto) → 'juiz-indisponivel' (passageiro)", async () => {
    julgar.mockResolvedValue({ review: null, motivo: "erro-api" });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({
      kind: "juiz-indisponivel",
      causa: "erro-api",
    });
  });

  it("a cota gratuita do dia acabou → 'juiz-indisponivel' com a causa (não é defeito do candidato)", async () => {
    julgar.mockResolvedValue({ review: null, motivo: "sem-cota" });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({
      kind: "juiz-indisponivel",
      causa: "sem-cota",
    });
  });

  it("o juiz respondeu sem veredito (bloqueio, fora do formato) → 'sem-veredito' (repete)", async () => {
    julgar.mockResolvedValue({ review: null, motivo: "fora-do-contrato" });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({ kind: "sem-veredito" });
  });

  it("o juiz diz que não recebeu quadro nenhum → 'sem-quadros'", async () => {
    julgar.mockResolvedValue({ review: null, motivo: "sem-quadros" });
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({ kind: "sem-quadros" });
  });

  it("NUNCA lança: extrator ou juiz injetados que lançam viram resultado", async () => {
    extrair.mockRejectedValue(new Error("disco cheio"));
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({ kind: "sem-quadros" });

    extrair.mockResolvedValue(QUADROS);
    julgar.mockRejectedValue(new Error("erro inesperado"));
    expect(await conferirClipeDoRadar({ ...BASE, extrair, julgar })).toEqual({
      kind: "juiz-indisponivel",
      causa: "erro-api",
    });
  });
});
