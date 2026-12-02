// src/media/__tests__/tweet-reel-speech-processos.test.ts
//
// Fase 14 (2b, revisão) — o que o detector de fala PEDE aos processos de fora:
// ffmpeg (extração com a 2ª saída PCM), ffprobe (sonda) e Python (Silero VAD).
//
// O tweet-reel-speech-check.test.ts injeta tudo e por isso não vê a borda: na
// revisão, tirar o teto de tempo do Python, deixar de pedir o PCM ao ffmpeg, não
// apagar o PCM quando a extração falha e tirar o teto do ffprobe passavam em
// todos os testes do `npm test`. Aqui o child_process é simulado (nenhum binário
// roda — o CI só instala Pillow) e o que se confere são os argumentos e as
// opções de cada processo, com as funções de verdade.
//
// Por que importa: sem o teto, um Python travado segura a montagem em large-1x
// até o maxDuration de 900 s; sem o PCM, o detector fica "indisponível" em toda
// montagem e o 2b vira M-240 em silêncio.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Retorno = (err: Error | null, saida?: { stdout: string; stderr: string }) => void;
type Chamada = [bin: string, args: string[], opcoes: Record<string, unknown>, cb: Retorno];

// ---- vi.hoisted: o mock ANTES do hoisting de vi.mock ----
const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }));
vi.mock("child_process", () => ({ execFile }));

// Importar DEPOIS do mock: os dois módulos fazem promisify(execFile) ao carregar.
import {
  buildTranscriptionAudioArgs,
  detectSpeech,
  extractTranscriptionAudio,
  prepareTweetReelSubtitles,
  SPEECH_DETECT_TIMEOUT_MS,
} from "../tweet-reel-subtitles.js";
import { probeMedia } from "../media-probe.js";
import type { TranscricaoResultado } from "../../generation/tweet-reel-transcript.js";

/** Saída real do detect_speech.py, encurtada a um trecho. */
const SAIDA_DO_DETECTOR =
  '{"speech_seconds": 71.264, "ratio": 0.8592, "longest_run": 5.824, "p_max": 1.0, ' +
  '"segments": [[0.13, 3.04]], "duration": 82.944, "ok": true, "elapsed_ms": 767}';
const MEDIDA = {
  speechSeconds: 71.264,
  ratio: 0.8592,
  longestRun: 5.824,
  pMax: 1,
  segments: [{ start: 0.13, end: 3.04 }],
};
/** Recorte da saída real do ffprobe para um clipe com vídeo e áudio. */
const SONDA_COM_AUDIO = JSON.stringify({
  streams: [
    { codec_type: "video", width: 1280, height: 720, duration: "20.0" },
    { codec_type: "audio", duration: "20.0" },
  ],
  format: { duration: "20.0" },
});
const BYTES_DO_FLAC = Buffer.from("fLaC-de-teste");

/** Caminho do FLAC e do PCM dentro do comando do ffmpeg da extração. */
const flacDoComando = (args: string[]) => args[args.indexOf("flac") + 1];
const pcmDoComando = (args: string[]) =>
  args.includes("s16le") ? args[args.indexOf("s16le") + 1] : null;

/** Comportamento de cada binário simulado. */
interface Processos {
  ffmpeg?: (args: string[]) => Error | null;
  ffprobe?: () => string | Error;
  python?: () => string | Error;
}

/** Roteia o execFile simulado pelo nome do binário. */
function simular(p: Processos) {
  execFile.mockImplementation((...[bin, args, , cb]: Chamada) => {
    if (bin === "ffmpeg") {
      const erro = p.ffmpeg ? p.ffmpeg(args) : gravarSaidasDoFfmpeg(args);
      return erro ? cb(erro) : cb(null, { stdout: "", stderr: "" });
    }
    const saida = bin === "ffprobe" ? p.ffprobe?.() : p.python?.();
    if (saida === undefined) return cb(new Error(`processo não esperado: ${bin}`));
    return saida instanceof Error ? cb(saida) : cb(null, { stdout: saida, stderr: "" });
  });
}

/** O que o ffmpeg de verdade faria: grava o FLAC e, se pedido, o PCM. */
function gravarSaidasDoFfmpeg(args: string[]): null {
  writeFileSync(flacDoComando(args), BYTES_DO_FLAC);
  const pcm = pcmDoComando(args);
  if (pcm) writeFileSync(pcm, Buffer.alloc(3200));
  return null;
}

const chamadasDe = (bin: string) =>
  (execFile.mock.calls as Chamada[]).filter((c) => c[0] === bin);

const PCM = join(tmpdir(), "tweetreel-vad-processos-2b.pcm");
const flacDoJob = (jobId: string) => join(tmpdir(), `tweetreel-sub-${jobId}.flac`);
const pcmDoJob = (jobId: string) => join(tmpdir(), `tweetreel-vad-${jobId}.pcm`);
const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  execFile.mockReset();
  // Binários no default: é o nome que o roteador acima reconhece.
  delete process.env.FFMPEG_PATH;
  delete process.env.FFPROBE_PATH;
  delete process.env.PYTHON_BIN_PATH;
  delete process.env.TWEET_REEL_SPEECH_CHECK;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  rmSync(PCM, { force: true });
  vi.restoreAllMocks();
});

describe("fase 14 (2b, revisão) — o processo do detector (Python)", () => {
  it("roda com o teto de tempo SPEECH_DETECT_TIMEOUT_MS, teto de saída e sem janela", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    simular({ python: () => SAIDA_DO_DETECTOR });

    expect(await detectSpeech(PCM)).toEqual(MEDIDA);

    expect(execFile).toHaveBeenCalledTimes(1);
    const [bin, args, opcoes] = execFile.mock.calls[0] as Chamada;
    expect(bin).toBe("python");
    expect(args).toEqual(["./src/python/detect_speech.py", JSON.stringify({ pcm_path: PCM })]);
    // Sem `timeout`, um Python travado segura a montagem até o maxDuration (900 s).
    expect(opcoes).toEqual({
      timeout: SPEECH_DETECT_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("usa o binário do PYTHON_BIN_PATH (o venv que a pythonExtension define no container)", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    process.env.PYTHON_BIN_PATH = "/opt/venv/bin/python";
    execFile.mockImplementation((...[, , , cb]: Chamada) =>
      cb(null, { stdout: SAIDA_DO_DETECTOR, stderr: "" })
    );
    expect(await detectSpeech(PCM)).toEqual(MEDIDA);
    expect((execFile.mock.calls[0] as Chamada)[0]).toBe("/opt/venv/bin/python");
  });

  it("tempo esgotado (o execFile mata o processo e devolve erro) → null, com o motivo no log", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    simular({
      python: () => Object.assign(new Error("Command failed: python (SIGTERM)"), { killed: true }),
    });
    expect(await detectSpeech(PCM)).toBeNull();
    expect(String(vi.mocked(console.warn).mock.calls[0][0])).toContain("Command failed: python");
  });
});

describe("fase 14 (2b, revisão) — o ffmpeg da extração", () => {
  const base = { videoPath: "/tmp/clipe-processos.mp4", maxSeconds: 300 };

  it("com pcmPath: UM ffmpeg, com a 2ª saída PCM no caminho pedido; devolve o FLAC e apaga o temporário", async () => {
    simular({});
    const jobId = "processos-com-pcm";

    const flac = await extractTranscriptionAudio({ ...base, jobId, pcmPath: PCM });

    expect(flac?.equals(BYTES_DO_FLAC)).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(1);
    const [bin, args, opcoes] = execFile.mock.calls[0] as Chamada;
    expect(bin).toBe("ffmpeg");
    expect(args).toEqual(
      buildTranscriptionAudioArgs({
        src: base.videoPath,
        maxSeconds: 300,
        flacPath: flacDoJob(jobId),
        pcmPath: PCM,
      })
    );
    // o PCM foi pedido de fato (sem ele o detector fica indisponível em toda montagem)
    expect(pcmDoComando(args)).toBe(PCM);
    expect(args.slice(-5)).toEqual(["-c:a", "pcm_s16le", "-f", "s16le", PCM]);
    expect(opcoes).toEqual({ maxBuffer: 64 * 1024 * 1024 });
    // o FLAC temporário some; o PCM é de quem chamou e fica
    expect(existsSync(flacDoJob(jobId))).toBe(false);
    expect(existsSync(PCM)).toBe(true);
  });

  it("sem pcmPath: o comando de antes do 2b, com uma saída só", async () => {
    simular({});
    const jobId = "processos-sem-pcm";
    const flac = await extractTranscriptionAudio({ ...base, jobId });
    expect(flac?.equals(BYTES_DO_FLAC)).toBe(true);
    const [, args] = execFile.mock.calls[0] as Chamada;
    expect(args).toEqual([
      "-y", "-i", base.videoPath, "-vn", "-ac", "1", "-ar", "16000",
      "-t", "300", "-c:a", "flac", flacDoJob(jobId),
    ]);
  });

  it("faixa DASH separada: a entrada do ffmpeg é o áudio, não o vídeo", async () => {
    simular({});
    await extractTranscriptionAudio({
      ...base,
      audioPath: "/tmp/faixa-dash.m4a",
      jobId: "processos-dash",
      pcmPath: PCM,
    });
    const [, args] = execFile.mock.calls[0] as Chamada;
    expect(args[args.indexOf("-i") + 1]).toBe("/tmp/faixa-dash.m4a");
  });

  it("usa o binário do FFMPEG_PATH", async () => {
    process.env.FFMPEG_PATH = "/opt/ffmpeg/bin/ffmpeg";
    execFile.mockImplementation((...[, args, , cb]: Chamada) => {
      gravarSaidasDoFfmpeg(args);
      cb(null, { stdout: "", stderr: "" });
    });
    await extractTranscriptionAudio({ ...base, jobId: "processos-bin" });
    expect((execFile.mock.calls[0] as Chamada)[0]).toBe("/opt/ffmpeg/bin/ffmpeg");
  });

  it("o ffmpeg falha no meio: devolve null e o PCM pela metade NÃO fica para trás", async () => {
    const jobId = "processos-falha";
    simular({
      ffmpeg: (args) => {
        // o ffmpeg chegou a abrir as duas saídas antes de morrer
        gravarSaidasDoFfmpeg(args);
        return new Error("ffmpeg saiu com código 1");
      },
    });

    expect(await extractTranscriptionAudio({ ...base, jobId, pcmPath: PCM })).toBeNull();

    expect(existsSync(PCM)).toBe(false);
    expect(existsSync(flacDoJob(jobId))).toBe(false);
  });

  it("o ffmpeg falha sem pcmPath: null, como antes", async () => {
    simular({ ffmpeg: () => new Error("ffmpeg ausente") });
    expect(await extractTranscriptionAudio({ ...base, jobId: "processos-falha-sem-pcm" })).toBeNull();
  });

  it("FLAC vazio (clipe sem faixa de áudio que o ffmpeg não acusou) → null", async () => {
    const jobId = "processos-vazio";
    simular({
      ffmpeg: (args) => {
        writeFileSync(flacDoComando(args), Buffer.alloc(0));
        return null;
      },
    });
    expect(await extractTranscriptionAudio({ ...base, jobId })).toBeNull();
    expect(existsSync(flacDoJob(jobId))).toBe(false);
  });
});

describe("fase 14 (2b, revisão) — o ffprobe da sonda", () => {
  it("roda com teto de 30 s e teto de saída, pedindo formato e faixas em JSON", async () => {
    simular({ ffprobe: () => SONDA_COM_AUDIO });

    expect(await probeMedia("/tmp/clipe-processos.mp4")).toEqual({
      durationSeconds: 20,
      width: 1280,
      height: 720,
      rotation: 0,
      audio: "sim",
    });

    expect(execFile).toHaveBeenCalledTimes(1);
    const [bin, args, opcoes] = execFile.mock.calls[0] as Chamada;
    expect(bin).toBe("ffprobe");
    expect(args).toEqual([
      "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
      "/tmp/clipe-processos.mp4",
    ]);
    // Sem `timeout`, um ffprobe travado num arquivo corrompido segura a montagem.
    expect(opcoes).toEqual({ maxBuffer: 8 * 1024 * 1024, timeout: 30_000 });
  });

  it("usa o binário do FFPROBE_PATH; tempo esgotado → sonda de erro (não sabemos)", async () => {
    process.env.FFPROBE_PATH = "/opt/ffmpeg/bin/ffprobe";
    execFile.mockImplementation((...[, , , cb]: Chamada) =>
      cb(Object.assign(new Error("Command failed: ffprobe (SIGTERM)"), { killed: true }))
    );
    expect((await probeMedia("/tmp/travado.mp4")).audio).toBe("erro");
    expect((execFile.mock.calls[0] as Chamada)[0]).toBe("/opt/ffmpeg/bin/ffprobe");
  });
});

describe("fase 14 (2b, revisão) — a montagem liga os três processos", () => {
  const LEGENDAS: TranscricaoResultado = {
    kind: "legendas",
    segments: [{ start: 0, end: 2, text: "Olá, pessoal" }],
  };

  it("o PCM que o ffmpeg grava é o que o Python lê; a medida chega ao veredito e o PCM some no fim", async () => {
    const jobId = "processos-ponta-a-ponta";
    let pcmExistiaNoPython = false;
    simular({
      python: () => {
        pcmExistiaNoPython = existsSync(pcmDoJob(jobId));
        return SAIDA_DO_DETECTOR;
      },
    });

    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-processos.mp4",
      maxSeconds: 300,
      jobId,
      transcrever: async () => LEGENDAS,
    });

    expect(veredito).toEqual({
      kind: "legendas",
      cues: [{ start: 0, end: 2, lines: ["Olá, pessoal"] }],
      fala: { classe: "fala", medida: MEDIDA },
    });
    const [ffmpeg] = chamadasDe("ffmpeg");
    const [python] = chamadasDe("python");
    expect(chamadasDe("ffmpeg")).toHaveLength(1);
    expect(chamadasDe("python")).toHaveLength(1);
    expect(chamadasDe("ffprobe")).toHaveLength(0);
    expect(pcmDoComando(ffmpeg[1])).toBe(pcmDoJob(jobId));
    expect(JSON.parse(python[1][1])).toEqual({ pcm_path: pcmDoJob(jobId) });
    expect(python[2].timeout).toBe(SPEECH_DETECT_TIMEOUT_MS);
    expect(pcmExistiaNoPython).toBe(true);
    expect(existsSync(pcmDoJob(jobId))).toBe(false);
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining("detector de fala — fala: 71,3 s de fala (86% das janelas)")
    );
  });

  it("o ffmpeg não extrai e o ffprobe vê a faixa de áudio → 'falhou' por extração, sem Python nem Gemini", async () => {
    const jobId = "processos-extracao";
    const transcrever = vi.fn(async () => LEGENDAS);
    simular({
      ffmpeg: () => new Error("ffmpeg saiu com código 1"),
      ffprobe: () => SONDA_COM_AUDIO,
    });

    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-processos.mp4",
      maxSeconds: 300,
      jobId,
      transcrever,
    });

    expect(veredito.kind).toBe("falhou");
    expect(veredito.kind === "falhou" && veredito.causa).toBe("extracao");
    expect(chamadasDe("ffprobe")).toHaveLength(1);
    expect(chamadasDe("ffprobe")[0][1].at(-1)).toBe("/tmp/clipe-processos.mp4");
    expect(chamadasDe("ffprobe")[0][2].timeout).toBe(30_000);
    expect(chamadasDe("python")).toHaveLength(0);
    expect(transcrever).not.toHaveBeenCalled();
    expect(existsSync(pcmDoJob(jobId))).toBe(false);
  });

  it("TWEET_REEL_SPEECH_CHECK=off: só o ffmpeg de antes roda — sem PCM, sem ffprobe e sem Python", async () => {
    process.env.TWEET_REEL_SPEECH_CHECK = "off";
    const jobId = "processos-flag-off";
    simular({});

    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-processos.mp4",
      maxSeconds: 300,
      jobId,
      transcrever: async () => LEGENDAS,
    });

    expect(veredito).toEqual({ kind: "legendas", cues: [{ start: 0, end: 2, lines: ["Olá, pessoal"] }] });
    expect(execFile).toHaveBeenCalledTimes(1);
    const [bin, args] = execFile.mock.calls[0] as Chamada;
    expect(bin).toBe("ffmpeg");
    expect(pcmDoComando(args)).toBeNull();
    expect(existsSync(pcmDoJob(jobId))).toBe(false);
  });
});
