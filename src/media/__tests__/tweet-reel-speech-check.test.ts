// src/media/__tests__/tweet-reel-speech-check.test.ts
//
// Fase 14 (2b) — o detector de fala local dentro do prepareTweetReelSubtitles.
//
// O que este arquivo trava:
//   1. TWEET_REEL_SPEECH_CHECK=off → comportamento IDÊNTICO ao do M-240: mesmas
//      chamadas (com os mesmos argumentos), mesmas pausas, mesmos avisos e mesmo
//      veredito, conferido contra uma cópia literal do código anterior em 150
//      cenários; o comando do ffmpeg da extração é byte a byte o de antes.
//   2. Flag ligada e detector indisponível → também o M-240.
//   3. Flag ligada e detector respondendo → a matriz do speech-check.ts:
//      fala medida + "sem fala" do Gemini → refaz com os trechos e, persistindo,
//      "falhou"; faixa de áudio que não extrai → "falhou"; só música + Gemini
//      fora do ar → segue sem legenda.
//   4. Só o caminho do tweet-reel importa o detector (geração de conteúdo dos
//      clientes do SaaS não passa por aqui).
//
// Tudo injetado: nenhum teste roda ffmpeg, ffprobe, Python ou Gemini (o CI só
// instala Pillow). A prova com áudio real é o harness
// _speech-check.harness.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  buildTranscriptionAudioArgs,
  destinoDaLegendaQueFalhou,
  detectSpeech,
  deveSegurarSemLegenda,
  prepareTweetReelSubtitles,
  segmentsToCues,
  tweetReelSpeechCheckEnabled,
  SPEECH_DETECT_TIMEOUT_MS,
  SUBTITLE_RETRY_DELAY_MS,
  type LegendaVeredito,
} from "../tweet-reel-subtitles.js";
import type {
  TranscricaoOpcoes,
  TranscricaoResultado,
} from "../../generation/tweet-reel-transcript.js";
import type { SpeechMeasure } from "../speech-check.js";
import type { MediaProbe } from "../media-probe.js";

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  delete process.env.TWEET_REEL_SPEECH_CHECK;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  vi.restoreAllMocks();
});

// ── Respostas do Gemini usadas nos roteiros ─────────────────────────────────
const MAX_SECONDS = 300;
const LEGENDAS: TranscricaoResultado = {
  kind: "legendas",
  segments: [{ start: 0, end: 2, text: "Olá, pessoal" }],
};
/** Legendas só DEPOIS do corte do reel: nenhuma tela — conta como "sem fala" (M-240). */
const LEGENDAS_FORA_DO_CORTE: TranscricaoResultado = {
  kind: "legendas",
  segments: [{ start: MAX_SECONDS + 100, end: MAX_SECONDS + 102, text: "depois do corte" }],
};
const SEM_FALA: TranscricaoResultado = { kind: "sem-fala" };
const falhou = (n: number): TranscricaoResultado => ({ kind: "falhou", motivo: `motivo-${n}` });

/** L = legendas, L0 = legendas sem tela, S = sem fala, F = falhou, X = lança. */
type Passo = "L" | "L0" | "S" | "F" | "X";
const PASSOS: Passo[] = ["L", "L0", "S", "F", "X"];

function respostaDo(passo: Passo, n: number): TranscricaoResultado {
  if (passo === "X") throw new Error(`gemini explodiu na chamada ${n}`);
  if (passo === "L") return LEGENDAS;
  if (passo === "L0") return LEGENDAS_FORA_DO_CORTE;
  if (passo === "S") return SEM_FALA;
  return falhou(n);
}

// ── Medidas do detector (as duas primeiras são as medidas reais de 01/12/2026) ─
const MEDIDA_FALA: SpeechMeasure = {
  speechSeconds: 71.264,
  ratio: 0.8592,
  longestRun: 5.824,
  pMax: 1,
  segments: [
    { start: 0.13, end: 3.04 },
    { start: 3.46, end: 13.5 },
    { start: 20, end: 31.2 },
  ],
};
const MEDIDA_MUSICA: SpeechMeasure = {
  speechSeconds: 0,
  ratio: 0,
  longestRun: 0,
  pMax: 0.0551,
  segments: [],
};
const MEDIDA_DUVIDOSA: SpeechMeasure = {
  speechSeconds: 1.6,
  ratio: 0.03,
  longestRun: 0.512,
  pMax: 0.93,
  segments: [{ start: 4, end: 5.1 }],
};

const sonda = (audio: MediaProbe["audio"]): MediaProbe => ({
  durationSeconds: 60,
  width: 1280,
  height: 720,
  rotation: 0,
  audio,
});

// ════════════════════════════════════════════════════════════════════════════
// 1. Comando do ffmpeg
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2b) — comando do ffmpeg da extração", () => {
  // Comando de ANTES do 2b, escrito à mão (era o array literal dentro do
  // extractTranscriptionAudio): sem PCM tem de ser byte a byte este.
  const COMANDO_ANTIGO = [
    "-y", "-i", "/tmp/clipe.mp4", "-vn", "-ac", "1", "-ar", "16000",
    "-t", "300", "-c:a", "flac", "/tmp/saida.flac",
  ];

  it("sem PCM = comando idêntico ao de antes (uma saída FLAC)", () => {
    const base = { src: "/tmp/clipe.mp4", maxSeconds: 300, flacPath: "/tmp/saida.flac" };
    expect(buildTranscriptionAudioArgs(base)).toEqual(COMANDO_ANTIGO);
    expect(buildTranscriptionAudioArgs({ ...base, pcmPath: null })).toEqual(COMANDO_ANTIGO);
    expect(buildTranscriptionAudioArgs({ ...base, pcmPath: "" })).toEqual(COMANDO_ANTIGO);
  });

  it("com PCM: o MESMO ffmpeg ganha uma 2ª saída s16le mono 16 kHz, com o mesmo corte", () => {
    const args = buildTranscriptionAudioArgs({
      src: "/tmp/clipe.mp4",
      maxSeconds: 300,
      flacPath: "/tmp/saida.flac",
      pcmPath: "/tmp/saida.pcm",
    });
    expect(args).toEqual([
      ...COMANDO_ANTIGO,
      "-vn", "-ac", "1", "-ar", "16000", "-t", "300",
      "-c:a", "pcm_s16le", "-f", "s16le", "/tmp/saida.pcm",
    ]);
    // uma entrada só: o áudio é decodificado uma vez para as duas saídas
    expect(args.filter((a) => a === "-i")).toHaveLength(1);
  });

  it("o corte do PCM acompanha o teto do reel", () => {
    const args = buildTranscriptionAudioArgs({
      src: "a.mp4",
      maxSeconds: 90,
      flacPath: "a.flac",
      pcmPath: "a.pcm",
    });
    expect(args.filter((a) => a === "90")).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 2. A flag
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2b) — flag TWEET_REEL_SPEECH_CHECK", () => {
  it("default ON; off/0/false desligam; on/1/true ligam", () => {
    expect(tweetReelSpeechCheckEnabled()).toBe(true);
    for (const v of ["off", "0", "false", "OFF"]) {
      process.env.TWEET_REEL_SPEECH_CHECK = v;
      expect(tweetReelSpeechCheckEnabled(), v).toBe(false);
    }
    for (const v of ["on", "1", "true"]) {
      process.env.TWEET_REEL_SPEECH_CHECK = v;
      expect(tweetReelSpeechCheckEnabled(), v).toBe(true);
    }
  });

  it("valor desconhecido avisa e fica no default (ligado)", () => {
    process.env.TWEET_REEL_SPEECH_CHECK = "talvez";
    expect(tweetReelSpeechCheckEnabled()).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("TWEET_REEL_SPEECH_CHECK=talvez")
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 3. Diferencial contra o código anterior (M-240)
// ════════════════════════════════════════════════════════════════════════════

type Extracao = "ok" | "null" | "lanca";
interface Cenario {
  extracao: Extracao;
  roteiro: [Passo, Passo];
  dormirLanca: boolean;
}

/**
 * CÓPIA LITERAL do corpo do prepareTweetReelSubtitles de antes do 2b (commit
 * d90cbfc), só com as dependências obrigatórias. É a régua do "idêntico".
 */
async function referenciaM240(params: {
  videoPath: string;
  audioPath?: string | null;
  maxSeconds: number;
  jobId: string;
  transcrever: (audio: Buffer, mime: string) => Promise<TranscricaoResultado>;
  dormir: (ms: number) => Promise<void>;
  extrair: (p: Record<string, unknown>) => Promise<Buffer | null>;
}): Promise<LegendaVeredito> {
  const { transcrever, dormir, extrair } = params;
  try {
    const audio = await extrair(params);
    if (!audio) {
      console.info(
        "[tweet-reel-subtitles] M-235: clipe sem áudio extraível — sem fala, sem legenda"
      );
      return { kind: "sem-fala" };
    }
    let r = await transcrever(audio, "audio/flac");
    if (r.kind === "falhou") {
      console.warn(
        `[tweet-reel-subtitles] M-240: 1ª tentativa de legenda falhou (${r.motivo}) — tentando de novo`
      );
      await dormir(SUBTITLE_RETRY_DELAY_MS);
      r = await transcrever(audio, "audio/flac");
    }
    if (r.kind === "falhou") return r;
    if (r.kind === "sem-fala") return r;
    const cues = segmentsToCues(r.segments, params.maxSeconds);
    return cues.length > 0 ? { kind: "legendas", cues } : { kind: "sem-fala" };
  } catch (err) {
    return {
      kind: "falhou",
      motivo: `legenda indisponível — ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

type Implementacao = (params: Parameters<typeof referenciaM240>[0]) => Promise<LegendaVeredito>;
/** O código de hoje, com a mesma assinatura da referência (as dependências são as mesmas). */
const atual = prepareTweetReelSubtitles as unknown as Implementacao;
/** O veredito saiu do catch geral (algo lançou no meio)? */
const veioDoCatch = (v: LegendaVeredito) =>
  v.kind === "falhou" && v.motivo.startsWith("legenda indisponível — ");

/** Roda uma implementação num cenário e devolve o rastro completo + o veredito. */
async function rastrear(
  impl: Implementacao,
  cenario: Cenario,
  extras: Record<string, unknown> = {}
): Promise<{ rastro: string[]; veredito: LegendaVeredito }> {
  const rastro: string[] = [];
  vi.mocked(console.info).mockImplementation((m?: unknown) => void rastro.push(`info:${String(m)}`));
  vi.mocked(console.warn).mockImplementation((m?: unknown) => void rastro.push(`warn:${String(m)}`));
  const AUDIO = Buffer.from("flac-do-teste");
  let chamadas = 0;
  const veredito = await impl({
    videoPath: "/tmp/clipe-2b.mp4",
    maxSeconds: MAX_SECONDS,
    jobId: "diferencial-2b",
    extrair: async (p) => {
      rastro.push(`extrair:video=${String(p.videoPath)}:max=${String(p.maxSeconds)}:pcm=${"pcmPath" in p}`);
      if (cenario.extracao === "lanca") throw new Error("ffmpeg morreu");
      return cenario.extracao === "ok" ? AUDIO : null;
    },
    transcrever: async (...args: unknown[]) => {
      const n = ++chamadas;
      rastro.push(`transcrever:${n}:args=${args.length}:audio=${args[0] === AUDIO}:mime=${String(args[1])}`);
      return respostaDo(cenario.roteiro[n - 1] ?? "X", n);
    },
    dormir: async (ms) => {
      rastro.push(`dormir:${ms}`);
      if (cenario.dormirLanca) throw new Error("pausa interrompida");
    },
    ...extras,
  });
  return { rastro, veredito };
}

const CENARIOS: Cenario[] = (["ok", "null", "lanca"] as Extracao[]).flatMap((extracao) =>
  PASSOS.flatMap((a) =>
    PASSOS.flatMap((b) =>
      [false, true].map((dormirLanca) => ({ extracao, roteiro: [a, b] as [Passo, Passo], dormirLanca }))
    )
  )
);
const nome = (c: Cenario) =>
  `extração=${c.extracao} roteiro=${c.roteiro.join(",")} dormirLança=${c.dormirLanca}`;

describe("fase 14 (2b) — TWEET_REEL_SPEECH_CHECK=off é o M-240, sem tirar nem pôr", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_SPEECH_CHECK = "off";
  });

  it(`rastro e veredito idênticos ao código anterior em ${CENARIOS.length} cenários`, async () => {
    expect(CENARIOS).toHaveLength(150);
    for (const cenario of CENARIOS) {
      const antes = await rastrear(referenciaM240, cenario);
      const depois = await rastrear(atual, cenario);
      expect(depois.rastro, nome(cenario)).toEqual(antes.rastro);
      expect(depois.veredito, nome(cenario)).toEqual(antes.veredito);
      // nenhum campo novo no veredito (nem `fala` nem `causa`)
      expect(Object.keys(depois.veredito).sort(), nome(cenario)).toEqual(
        Object.keys(antes.veredito).sort()
      );
    }
  });

  it("nem a sonda nem o detector são chamados, e a extração não recebe pcmPath", async () => {
    const sondar = vi.fn(async () => sonda("sim"));
    const detectar = vi.fn(async () => MEDIDA_FALA);
    for (const extracao of ["ok", "null", "lanca"] as Extracao[]) {
      const { rastro } = await rastrear(
        atual,
        { extracao, roteiro: ["S", "S"], dormirLanca: false },
        { sondar, detectar }
      );
      expect(rastro[0]).toBe("extrair:video=/tmp/clipe-2b.mp4:max=300:pcm=false");
    }
    expect(sondar).not.toHaveBeenCalled();
    expect(detectar).not.toHaveBeenCalled();
  });

  it("fala medida não entra na conta: 'sem fala' do Gemini libera, como antes", async () => {
    const { veredito, rastro } = await rastrear(
      atual,
      { extracao: "ok", roteiro: ["S", "L"], dormirLanca: false },
      { detectar: async () => MEDIDA_FALA }
    );
    expect(veredito).toEqual({ kind: "sem-fala" });
    expect(rastro.filter((e) => e.startsWith("transcrever"))).toHaveLength(1);
  });

  it("faixa de áudio que não extrai continua 'sem fala', como antes", async () => {
    const { veredito } = await rastrear(
      atual,
      { extracao: "null", roteiro: ["L", "L"], dormirLanca: false },
      { sondar: async () => sonda("sim") }
    );
    expect(veredito).toEqual({ kind: "sem-fala" });
  });
});

describe("fase 14 (2b) — flag ligada e detector indisponível = M-240", () => {
  /** O rastro só pode diferir no pcmPath que a extração passa a receber. */
  const semPcm = (rastro: string[]) => rastro.map((e) => e.replace(":pcm=true", ":pcm=false"));

  it.each([
    ["o detector devolve null (Python/onnxruntime fora, tempo esgotado)", async () => null],
    [
      "o detector lança",
      async () => {
        throw new Error("detector quebrou");
      },
    ],
  ])("%s → rastro e veredito do M-240 nos 150 cenários", async (_nome, detectar) => {
    for (const cenario of CENARIOS) {
      const antes = await rastrear(referenciaM240, cenario);
      const depois = await rastrear(atual, cenario, {
        detectar,
        // sonda que não sabe dizer: vale o "sem fala" do M-240
        sondar: async () => sonda("erro"),
      });
      expect(semPcm(depois.rastro), nome(cenario)).toEqual(antes.rastro);
      expect(depois.veredito, nome(cenario)).toEqual(antes.veredito);
      expect(Object.keys(depois.veredito).sort(), nome(cenario)).toEqual(
        Object.keys(antes.veredito).sort()
      );
      // a única diferença: a extração foi chamada pedindo o PCM
      expect(depois.rastro[0], nome(cenario)).toContain(":pcm=true");
    }
  });

  it("clipe 'duvidoso' (1,6 s de fala): mesmas chamadas, pausas e desfecho do M-240, só com a medida anexada", async () => {
    for (const cenario of CENARIOS.filter((c) => c.extracao === "ok")) {
      const antes = await rastrear(referenciaM240, cenario);
      const depois = await rastrear(atual, cenario, {
        detectar: async () => MEDIDA_DUVIDOSA,
      });
      const chamadas = (r: string[]) => r.filter((e) => /^(transcrever|dormir)/.test(e));
      expect(chamadas(depois.rastro), nome(cenario)).toEqual(chamadas(antes.rastro));
      // o veredito é o do M-240 mais o campo `fala`…
      const { fala, ...semFala } = depois.veredito;
      expect(semFala, nome(cenario)).toEqual(antes.veredito);
      // …menos quando algo lançou no meio: o catch geral não leva a medida.
      expect(fala, nome(cenario)).toEqual(
        veioDoCatch(antes.veredito) ? undefined : { classe: "duvidoso", medida: MEDIDA_DUVIDOSA }
      );
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 4. A matriz, de ponta a ponta (flag ligada, detector respondendo)
// ════════════════════════════════════════════════════════════════════════════

/** Monta uma chamada com tudo injetado e registra o que aconteceu. */
function montagem(opts: {
  roteiro: Passo[];
  medida?: SpeechMeasure | null;
  extracao?: Extracao;
  faixa?: MediaProbe["audio"];
  audioPath?: string | null;
}) {
  const AUDIO = Buffer.from("flac-do-teste");
  const transcricoes: Array<{ args: number; opcoes: TranscricaoOpcoes | undefined }> = [];
  const pausas: number[] = [];
  const eventos: string[] = [];
  let pcmDaExtracao: unknown;
  let pcmDoDetector: unknown;
  const sondar = vi.fn(async (_caminho: string) => sonda(opts.faixa ?? "erro"));
  const detectar = vi.fn(async (pcm: string) => {
    pcmDoDetector = pcm;
    eventos.push("detectar");
    return opts.medida === undefined ? MEDIDA_FALA : opts.medida;
  });
  const promessa = prepareTweetReelSubtitles({
    videoPath: "/tmp/clipe-2b.mp4",
    audioPath: opts.audioPath,
    maxSeconds: MAX_SECONDS,
    jobId: "matriz-2b",
    extrair: async (p) => {
      pcmDaExtracao = p.pcmPath;
      if (opts.extracao === "lanca") throw new Error("ffmpeg morreu");
      return opts.extracao === "null" ? null : AUDIO;
    },
    transcrever: async (...args) => {
      const n = transcricoes.push({ args: args.length, opcoes: args[2] });
      eventos.push(`transcrever:${n}`);
      return respostaDo(opts.roteiro[n - 1] ?? "X", n);
    },
    dormir: async (ms) => {
      pausas.push(ms);
      eventos.push("dormir");
    },
    sondar,
    detectar,
  });
  return promessa.then((veredito) => ({
    veredito,
    transcricoes,
    pausas,
    eventos,
    sondar,
    detectar,
    pcmDaExtracao,
    pcmDoDetector,
  }));
}

/** Os trechos da MEDIDA_FALA como vão ao prompt (segundos inteiros, unidos). */
const TRECHOS_NO_PROMPT = [
  { start: 0, end: 14 },
  { start: 20, end: 32 },
];

describe("fase 14 (2b) — clipe COM fala medida: legenda obrigatória", () => {
  it("legendas na 1ª → publica com legenda; o veredito leva a medida do detector", async () => {
    const r = await montagem({ roteiro: ["L"] });
    expect(r.veredito).toEqual({
      kind: "legendas",
      cues: [{ start: 0, end: 2, lines: ["Olá, pessoal"] }],
      fala: { classe: "fala", medida: MEDIDA_FALA },
    });
    expect(r.transcricoes).toEqual([{ args: 2, opcoes: undefined }]);
    expect(r.pausas).toEqual([]);
  });

  it("o Gemini diz 'sem fala' → refaz NA HORA com os trechos do detector e legenda", async () => {
    const r = await montagem({ roteiro: ["S", "L"] });
    expect(r.veredito.kind).toBe("legendas");
    expect(r.transcricoes).toEqual([
      { args: 2, opcoes: undefined },
      { args: 3, opcoes: { trechosDeFala: TRECHOS_NO_PROMPT } },
    ]);
    expect(r.pausas).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("refazendo com os trechos"));
  });

  it("'sem fala' de novo → FALHOU: o reel não vai ao ar em inglês sem legenda (antes ia)", async () => {
    const r = await montagem({ roteiro: ["S", "S"] });
    expect(r.veredito).toEqual({
      kind: "falhou",
      causa: "fala-sem-legenda",
      motivo:
        'o detector de fala local mediu 71,3 s de fala (86% das janelas), p_max 1,00, maior sequência 5,8 s e a transcrição respondeu "sem fala" nas duas tentativas',
      fala: { classe: "fala", medida: MEDIDA_FALA },
    });
    expect(deveSegurarSemLegenda(r.veredito, true)).toBe(true);
    expect(r.transcricoes).toHaveLength(2);
  });

  it("legendas que não viram tela (tudo depois do corte) contam como 'sem fala' e são contestadas", async () => {
    const achou = await montagem({ roteiro: ["L0", "L"] });
    expect(achou.veredito.kind).toBe("legendas");
    expect(achou.transcricoes[1].opcoes).toEqual({ trechosDeFala: TRECHOS_NO_PROMPT });
    const naoAchou = await montagem({ roteiro: ["L0", "L0"] });
    expect(naoAchou.veredito.kind).toBe("falhou");
    expect(naoAchou.veredito.kind === "falhou" && naoAchou.veredito.causa).toBe("fala-sem-legenda");
  });

  it("falha da API: pausa e 2ª tentativa como no M-240; duas falhas → falhou com o motivo do Gemini", async () => {
    const r = await montagem({ roteiro: ["F", "F"] });
    expect(r.veredito).toEqual({
      kind: "falhou",
      motivo: "motivo-2",
      fala: { classe: "fala", medida: MEDIDA_FALA },
    });
    expect(r.transcricoes).toEqual([
      { args: 2, opcoes: undefined },
      { args: 2, opcoes: undefined },
    ]);
    expect(r.pausas).toEqual([SUBTITLE_RETRY_DELAY_MS]);
    expect(console.warn).toHaveBeenCalledWith(
      "[tweet-reel-subtitles] M-240: 1ª tentativa de legenda falhou (motivo-1) — tentando de novo"
    );
  });

  it("falha, depois 'sem fala' → 3ª chamada, com os trechos", async () => {
    const r = await montagem({ roteiro: ["F", "S", "L"] });
    expect(r.veredito.kind).toBe("legendas");
    expect(r.transcricoes.map((t) => t.args)).toEqual([2, 2, 3]);
    expect(r.eventos.filter((e) => e !== "detectar")).toEqual([
      "transcrever:1",
      "dormir",
      "transcrever:2",
      "transcrever:3",
    ]);
  });

  it("a tentativa com trechos falha na API → pausa e repete COM os trechos; no máximo 3 chamadas", async () => {
    const r = await montagem({ roteiro: ["S", "F", "L"] });
    expect(r.veredito.kind).toBe("legendas");
    expect(r.transcricoes.map((t) => t.opcoes)).toEqual([
      undefined,
      { trechosDeFala: TRECHOS_NO_PROMPT },
      { trechosDeFala: TRECHOS_NO_PROMPT },
    ]);
    expect(r.eventos.filter((e) => e !== "detectar")).toEqual([
      "transcrever:1",
      "transcrever:2",
      "dormir",
      "transcrever:3",
    ]);
    expect(console.warn).toHaveBeenCalledWith(
      "[tweet-reel-subtitles] fase 14 (2b): a nova tentativa de legenda falhou (motivo-2) — tentando de novo"
    );

    const esgotou = await montagem({ roteiro: ["S", "F", "F", "L"] });
    expect(esgotou.veredito.kind).toBe("falhou");
    expect(esgotou.veredito.kind === "falhou" && esgotou.veredito.motivo).toBe("motivo-3");
    expect(esgotou.veredito.kind === "falhou" && esgotou.veredito.causa).toBeUndefined();
    expect(esgotou.transcricoes).toHaveLength(3);
  });

  it("fala medida sem nenhum trecho formado → a nova tentativa vai com a lista vazia (prompt de sempre)", async () => {
    const r = await montagem({
      roteiro: ["S", "S"],
      medida: { ...MEDIDA_FALA, segments: [] },
    });
    expect(r.transcricoes[1]).toEqual({ args: 3, opcoes: { trechosDeFala: [] } });
    expect(r.veredito.kind).toBe("falhou");
  });
});

describe("fase 14 (2b) — clipe SEM fala medida (só música): legenda não é obrigatória", () => {
  it("Gemini fora do ar → segue SEM legenda, sem pausa e sem 2ª tentativa (antes ficava segurado)", async () => {
    const r = await montagem({ roteiro: ["F", "L"], medida: MEDIDA_MUSICA });
    expect(r.veredito).toEqual({
      kind: "sem-fala",
      fala: { classe: "sem-fala", medida: MEDIDA_MUSICA },
    });
    expect(deveSegurarSemLegenda(r.veredito, true)).toBe(false);
    expect(r.transcricoes).toHaveLength(1);
    expect(r.pausas).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(
      "[tweet-reel-subtitles] fase 14 (2b): a transcrição falhou (motivo-1), mas o detector local não ouviu fala — segue sem legenda"
    );
  });

  it("o Gemini confirma 'sem fala' → sem legenda", async () => {
    const r = await montagem({ roteiro: ["S"], medida: MEDIDA_MUSICA });
    expect(r.veredito).toEqual({
      kind: "sem-fala",
      fala: { classe: "sem-fala", medida: MEDIDA_MUSICA },
    });
    expect(r.transcricoes).toEqual([{ args: 2, opcoes: undefined }]);
  });

  it("o Gemini acha fala que o detector não ouviu → as legendas valem", async () => {
    const r = await montagem({ roteiro: ["L"], medida: MEDIDA_MUSICA });
    expect(r.veredito.kind).toBe("legendas");
    expect(r.veredito.fala?.classe).toBe("sem-fala");
  });
});

describe("fase 14 (2b) — clipe duvidoso e detector indisponível", () => {
  it("duvidoso: 'sem fala' do Gemini libera (M-240) e a medida vai no veredito", async () => {
    const r = await montagem({ roteiro: ["S", "L"], medida: MEDIDA_DUVIDOSA });
    expect(r.veredito).toEqual({
      kind: "sem-fala",
      fala: { classe: "duvidoso", medida: MEDIDA_DUVIDOSA },
    });
    expect(r.transcricoes).toHaveLength(1);
  });

  it("duvidoso: duas falhas seguram (M-240)", async () => {
    const r = await montagem({ roteiro: ["F", "F"], medida: MEDIDA_DUVIDOSA });
    expect(r.veredito.kind).toBe("falhou");
    expect(deveSegurarSemLegenda(r.veredito, true)).toBe(true);
    expect(r.pausas).toEqual([SUBTITLE_RETRY_DELAY_MS]);
  });

  it("detector indisponível: o veredito não leva `fala` e vale o M-240", async () => {
    const r = await montagem({ roteiro: ["S"], medida: null });
    expect(r.veredito).toEqual({ kind: "sem-fala" });
    expect("fala" in r.veredito).toBe(false);
    const segurado = await montagem({ roteiro: ["F", "F"], medida: null });
    expect(segurado.veredito).toEqual({ kind: "falhou", motivo: "motivo-2" });
  });
});

// A linha "detector de fala — <classe>: <medida>" é a que se confere no 1º run
// em produção para saber se o detector rodou no container (Python do apt +
// onnxruntime do pip). Sem ela, detector que mede e detector indisponível ficam
// iguais no log de uma montagem que deu certo.
describe("fase 14 (2b) — a medida do detector vai para o log", () => {
  const linhasDaMedida = () =>
    vi
      .mocked(console.info)
      .mock.calls.map((c) => String(c[0]))
      .filter((linha) => linha.includes("detector de fala —"));

  it.each<[string, SpeechMeasure, string]>([
    ["fala", MEDIDA_FALA, "71,3 s de fala (86% das janelas), p_max 1,00, maior sequência 5,8 s"],
    ["sem-fala", MEDIDA_MUSICA, "0,0 s de fala (0% das janelas), p_max 0,06, maior sequência 0,0 s"],
    ["duvidoso", MEDIDA_DUVIDOSA, "1,6 s de fala (3% das janelas), p_max 0,93, maior sequência 0,5 s"],
  ])("classe %s → uma linha com a classe, a medida e o tempo", async (classe, medida, texto) => {
    await montagem({ roteiro: ["L"], medida });
    const linhas = linhasDaMedida();
    expect(linhas).toHaveLength(1);
    expect(linhas[0].startsWith(
      `[tweet-reel-subtitles] fase 14 (2b): detector de fala — ${classe}: ${texto} (medido em `
    )).toBe(true);
    expect(linhas[0]).toMatch(/\(medido em \d+ ms\)$/);
  });

  it("uma linha só por montagem, mesmo com três chamadas ao Gemini", async () => {
    const r = await montagem({ roteiro: ["S", "F", "L"] });
    expect(r.transcricoes).toHaveLength(3);
    expect(linhasDaMedida()).toHaveLength(1);
  });

  it("detector indisponível → nenhuma linha de medida", async () => {
    await montagem({ roteiro: ["L"], medida: null });
    expect(linhasDaMedida()).toEqual([]);
  });
});

/**
 * Extrator de teste: grava um PCM onde a montagem pediu. Se ela não pediu um
 * caminho na pasta temporária, LANÇA — um teste nunca cria arquivo solto no
 * repositório.
 */
function gravarPcmPedido(p: { pcmPath?: string | null }): string {
  if (typeof p.pcmPath !== "string" || !p.pcmPath.startsWith(tmpdir())) {
    throw new Error(`a montagem não pediu o PCM na pasta temporária: ${String(p.pcmPath)}`);
  }
  writeFileSync(p.pcmPath, Buffer.alloc(64));
  return p.pcmPath;
}

describe("fase 14 (2b) — o detector roda em paralelo e o PCM é dele", () => {
  it("o detector começa ANTES de a 1ª transcrição voltar e lê o PCM que a extração gravou", async () => {
    const r = await montagem({ roteiro: ["L"] });
    expect(r.eventos).toEqual(["detectar", "transcrever:1"]);
    expect(r.detectar).toHaveBeenCalledTimes(1);
    expect(typeof r.pcmDaExtracao).toBe("string");
    expect(r.pcmDoDetector).toBe(r.pcmDaExtracao);
    expect(String(r.pcmDaExtracao)).toContain("tweetreel-vad-matriz-2b.pcm");
    expect(String(r.pcmDaExtracao).startsWith(tmpdir())).toBe(true);
  });

  it("detector mais lento que o Gemini: a montagem ESPERA a medida antes de decidir", async () => {
    let soltar: (m: SpeechMeasure) => void = () => {};
    const medidaLenta = new Promise<SpeechMeasure>((resolve) => (soltar = resolve));
    let transcricoes = 0;
    const pendente = prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-2b.mp4",
      maxSeconds: MAX_SECONDS,
      jobId: "lento-2b",
      extrair: async () => Buffer.from("flac"),
      transcrever: async () => {
        transcricoes++;
        return falhou(transcricoes);
      },
      dormir: async () => {},
      detectar: () => medidaLenta,
    });
    // o Gemini já respondeu (falhou) e o detector ainda não: nada de 2ª chamada às cegas
    await new Promise((r) => setTimeout(r, 20));
    expect(transcricoes).toBe(1);
    soltar(MEDIDA_MUSICA);
    expect(await pendente).toEqual({
      kind: "sem-fala",
      fala: { classe: "sem-fala", medida: MEDIDA_MUSICA },
    });
    expect(transcricoes).toBe(1);
  });

  it("o PCM é apagado no fim — com veredito normal e com erro no meio", async () => {
    const rodar = async (jobId: string, transcrever: () => Promise<TranscricaoResultado>) => {
      let caminho = "";
      let existiaNoDetector = false;
      const veredito = await prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe-2b.mp4",
        maxSeconds: MAX_SECONDS,
        jobId,
        extrair: async (p) => {
          caminho = gravarPcmPedido(p);
          return Buffer.from("flac");
        },
        transcrever,
        dormir: async () => {},
        detectar: async (pcm) => {
          existiaNoDetector = existsSync(pcm);
          return MEDIDA_FALA;
        },
      });
      return { veredito, caminho, existiaNoDetector };
    };
    const ok = await rodar("limpeza-ok-2b", async () => LEGENDAS);
    expect(ok.existiaNoDetector).toBe(true);
    expect(ok.veredito.kind).toBe("legendas");
    expect(existsSync(ok.caminho)).toBe(false);

    const erro = await rodar("limpeza-erro-2b", async () => {
      throw new Error("gemini explodiu");
    });
    expect(erro.veredito).toEqual({
      kind: "falhou",
      motivo: "legenda indisponível — gemini explodiu",
    });
    expect(erro.existiaNoDetector).toBe(true);
    expect(existsSync(erro.caminho)).toBe(false);
  });

  it("a transcrição lança enquanto o detector ainda lê: o PCM só some DEPOIS que ele termina", async () => {
    let caminho = "";
    let existiaQuandoTerminouDeLer: boolean | null = null;
    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-2b.mp4",
      maxSeconds: MAX_SECONDS,
      jobId: "limpeza-corrida-2b",
      extrair: async (p) => {
        caminho = gravarPcmPedido(p);
        return Buffer.from("flac");
      },
      transcrever: async () => {
        throw new Error("gemini explodiu");
      },
      detectar: async (pcm) => {
        await new Promise((r) => setTimeout(r, 30));
        existiaQuandoTerminouDeLer = existsSync(pcm);
        return MEDIDA_FALA;
      },
    });
    expect(veredito.kind).toBe("falhou");
    expect(existiaQuandoTerminouDeLer).toBe(true);
    expect(existsSync(caminho)).toBe(false);
  });

  it("áudio extraído sem PCM no disco (extrator antigo): o detector real desiste sem subir o Python e vale o M-240", async () => {
    process.env.PYTHON_BIN_PATH = "/caminho/que/nao/existe/python-2b";
    const transcrever = vi.fn(async () => SEM_FALA);
    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-2b.mp4",
      maxSeconds: MAX_SECONDS,
      jobId: "sem-pcm-2b",
      extrair: async () => Buffer.from("flac"),
      transcrever,
    });
    expect(veredito).toEqual({ kind: "sem-fala" });
    expect(transcrever).toHaveBeenCalledTimes(1);
    const avisos = vi.mocked(console.warn).mock.calls.map((c) => String(c[0]));
    expect(avisos.some((a) => a.includes("detector de fala indisponível") && a.includes("stat"))).toBe(true);
    expect(avisos.some((a) => a.includes("spawn"))).toBe(false);
  });
});

describe("fase 14 (2b) — áudio que não extrai", () => {
  it("a faixa EXISTE e a extração falhou → FALHOU (antes virava 'sem fala' e o reel saía sem legenda)", async () => {
    const r = await montagem({ roteiro: ["L"], extracao: "null", faixa: "sim" });
    expect(r.veredito).toEqual({
      kind: "falhou",
      causa: "extracao",
      motivo:
        "o clipe tem faixa de áudio, mas a extração falhou (ffmpeg) — não dá para saber se há fala",
    });
    expect(deveSegurarSemLegenda(r.veredito, true)).toBe(true);
    expect(r.transcricoes).toEqual([]);
    expect(r.detectar).not.toHaveBeenCalled();
    expect(r.sondar).toHaveBeenCalledWith("/tmp/clipe-2b.mp4");
  });

  it("clipe sem faixa de áudio → sem fala, e o veredito diz 'sem-audio'", async () => {
    const r = await montagem({ roteiro: ["L"], extracao: "null", faixa: "nao" });
    expect(r.veredito).toEqual({ kind: "sem-fala", fala: { classe: "sem-audio", medida: null } });
    expect(deveSegurarSemLegenda(r.veredito, true)).toBe(false);
    expect(r.transcricoes).toEqual([]);
    expect(r.detectar).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(
      "[tweet-reel-subtitles] M-235: clipe sem áudio extraível — sem fala, sem legenda"
    );
  });

  it("a sonda não soube dizer → 'sem fala', exatamente como no M-240", async () => {
    const r = await montagem({ roteiro: ["L"], extracao: "null", faixa: "erro" });
    expect(r.veredito).toEqual({ kind: "sem-fala" });
    expect("fala" in r.veredito).toBe(false);
  });

  it("sonda que lança conta como 'não sei' (nunca segura o reel por causa dela)", async () => {
    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-2b.mp4",
      maxSeconds: MAX_SECONDS,
      jobId: "sonda-lanca-2b",
      extrair: async () => null,
      sondar: async () => {
        throw new Error("ffprobe morreu");
      },
    });
    expect(veredito).toEqual({ kind: "sem-fala" });
  });

  it("com faixa DASH separada, a sonda olha o MESMO arquivo que a extração (o áudio)", async () => {
    const r = await montagem({
      roteiro: ["L"],
      extracao: "null",
      faixa: "sim",
      audioPath: "/tmp/faixa-dash.m4a",
    });
    expect(r.sondar).toHaveBeenCalledWith("/tmp/faixa-dash.m4a");
    expect(r.veredito.kind).toBe("falhou");
  });

  it("extração que lança continua 'falhou' pelo catch (sem sonda)", async () => {
    const r = await montagem({ roteiro: ["L"], extracao: "lanca", faixa: "nao" });
    expect(r.veredito).toEqual({ kind: "falhou", motivo: "legenda indisponível — ffmpeg morreu" });
    expect(r.sondar).not.toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 5. O executor do detector (detectSpeech) nunca lança
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2b) — detectSpeech nunca lança", () => {
  const PCM = join(tmpdir(), "tweetreel-vad-teste-executor-2b.pcm");
  afterEach(() => rmSync(PCM, { force: true }));

  it("PCM ausente → null sem nem subir o Python", async () => {
    process.env.PYTHON_BIN_PATH = "/caminho/que/nao/existe/python-2b";
    expect(await detectSpeech(join(tmpdir(), "nao-existe-2b.pcm"))).toBeNull();
    // a falha é do stat do arquivo, não do spawn do binário
    const aviso = String(vi.mocked(console.warn).mock.calls[0]?.[0]);
    expect(aviso).toContain("detector de fala indisponível");
    expect(aviso).toContain("stat");
    expect(aviso).not.toContain("spawn");
  });

  it("PCM vazio → null", async () => {
    writeFileSync(PCM, Buffer.alloc(0));
    process.env.PYTHON_BIN_PATH = "/caminho/que/nao/existe/python-2b";
    expect(await detectSpeech(PCM)).toBeNull();
    expect(String(vi.mocked(console.warn).mock.calls[0]?.[0])).toContain("PCM vazio");
  });

  it("Python ausente → null (a legenda segue a regra do M-240)", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    process.env.PYTHON_BIN_PATH = "/caminho/que/nao/existe/python-2b";
    expect(await detectSpeech(PCM)).toBeNull();
    const aviso = String(vi.mocked(console.warn).mock.calls[0]?.[0]);
    expect(aviso).toContain("regra do M-240");
    expect(aviso.length).toBeLessThan(500);
  });

  it("o teto do detector cabe no maxDuration da montagem com folga", () => {
    expect(SPEECH_DETECT_TIMEOUT_MS).toBeLessThanOrEqual(60_000);
    expect(SPEECH_DETECT_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000);
  });

  // ── Com o processo injetado: o que o executor pede e o que faz com a resposta ──
  /** Saída real do script, encurtada a um trecho. */
  const SAIDA_OK =
    '{"speech_seconds": 71.264, "ratio": 0.8592, "longest_run": 5.824, "p_max": 1.0, ' +
    '"segments": [[0.13, 3.04]], "duration": 82.944, "ok": true, "elapsed_ms": 767}';
  const processo = (stdout: string) => vi.fn(async (_bin: string, _args: string[]) => ({ stdout }));

  it("chama o Python do PYTHON_BIN_PATH (default 'python') com o script do repositório e o PCM em JSON", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    const rodar = processo(SAIDA_OK);
    delete process.env.PYTHON_BIN_PATH;
    expect(await detectSpeech(PCM, rodar)).toEqual({
      speechSeconds: 71.264,
      ratio: 0.8592,
      longestRun: 5.824,
      pMax: 1,
      segments: [{ start: 0.13, end: 3.04 }],
    });
    expect(rodar).toHaveBeenCalledTimes(1);
    const [bin, args] = rodar.mock.calls[0];
    expect(bin).toBe("python");
    expect(args).toEqual(["./src/python/detect_speech.py", JSON.stringify({ pcm_path: PCM })]);
    // o script existe onde o executor o procura (relativo à raiz do projeto)
    expect(existsSync(join(process.cwd(), args[0]))).toBe(true);
    expect(console.warn).not.toHaveBeenCalled();

    // no container a pythonExtension do Trigger.dev define o binário do venv
    process.env.PYTHON_BIN_PATH = "/opt/venv/bin/python";
    await detectSpeech(PCM, rodar);
    expect(rodar.mock.calls[1][0]).toBe("/opt/venv/bin/python");
  });

  it("o script respondeu {ok:false} → null, e o MOTIVO do script vai para o log", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    const rodar = processo(
      '{"ok": false, "error": "onnxruntime/numpy indisponivel: No module named \'onnxruntime\'"}'
    );
    expect(await detectSpeech(PCM, rodar)).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(1);
    const aviso = String(vi.mocked(console.warn).mock.calls[0][0]);
    expect(aviso).toContain("detector de fala indisponível");
    expect(aviso).toContain("onnxruntime/numpy indisponivel: No module named 'onnxruntime'");
  });

  it("processo que falha (tempo esgotado, exit diferente de 0) → null, com o erro no log", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    const rodar = vi.fn(async () => {
      throw new Error("Command failed: python detect_speech.py (timeout)");
    });
    expect(await detectSpeech(PCM, rodar)).toBeNull();
    expect(String(vi.mocked(console.warn).mock.calls[0][0])).toContain("Command failed");
  });

  it("saída fora do contrato → null (nunca uma medida inventada)", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    expect(await detectSpeech(PCM, processo("Traceback (most recent call last):"))).toBeNull();
    expect(await detectSpeech(PCM, processo(""))).toBeNull();
    expect(await detectSpeech(PCM, processo('{"ok": true, "speech_seconds": 3}'))).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it("PCM ausente ou vazio → o processo nem é chamado", async () => {
    const rodar = processo(SAIDA_OK);
    expect(await detectSpeech(join(tmpdir(), "nao-existe-2b.pcm"), rodar)).toBeNull();
    writeFileSync(PCM, Buffer.alloc(0));
    expect(await detectSpeech(PCM, rodar)).toBeNull();
    expect(rodar).not.toHaveBeenCalled();
  });

  it("mensagem de erro enorme é cortada no log", async () => {
    writeFileSync(PCM, Buffer.alloc(3200));
    const rodar = vi.fn(async () => {
      throw new Error("x".repeat(5000));
    });
    expect(await detectSpeech(PCM, rodar)).toBeNull();
    expect(String(vi.mocked(console.warn).mock.calls[0][0]).length).toBeLessThan(500);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 5b. O que o deploy precisa levar
// ════════════════════════════════════════════════════════════════════════════
// Estático (lê os arquivos como texto/bytes): o detector só funciona no
// container se o modelo, o script e as dependências viajarem com o deploy.
describe("fase 14 (2b) — o modelo e as dependências viajam com o deploy", () => {
  const RAIZ = process.cwd();
  const ler = (relativo: string) => readFileSync(join(RAIZ, relativo), "utf8");

  it("o modelo do repositório é o que o README documenta (SHA-256 e tamanho)", () => {
    const sha = ler("src/python/models/README.md").match(/\| SHA-256 \| `([0-9a-f]{64})` \|/)?.[1];
    expect(sha, "o README tem de trazer o SHA-256 do modelo").toBeDefined();
    const modelo = readFileSync(join(RAIZ, "src/python/models/silero_vad.onnx"));
    expect(createHash("sha256").update(modelo).digest("hex")).toBe(sha);
    expect(modelo.length).toBe(2_204_103);
  });

  it("o trigger.config.ts empacota o modelo (additionalFiles) e os scripts Python", () => {
    const config = ler("trigger.config.ts");
    expect(config).toContain('"./src/python/models/*.onnx"');
    expect(config).toContain('scripts: ["./src/python/**/*.py"]');
  });

  it("o requirements.txt instala onnxruntime e numpy", () => {
    const pacotes = ler("requirements.txt")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(/[<>=!~\[ ]/)[0]);
    expect(pacotes).toContain("onnxruntime");
    expect(pacotes).toContain("numpy");
  });

  it("o detect_speech.py procura o modelo em models/silero_vad.onnx, ao lado dele", () => {
    const script = ler("src/python/detect_speech.py");
    expect(script).toContain('os.path.dirname(os.path.abspath(__file__)), "models", "silero_vad.onnx"');
    // contrato com o executor: lê o caminho do PCM do JSON em argv[1]
    expect(script).toContain('args.get("pcm_path")');
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 6. Quem segura o reel
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2b) — deveSegurarSemLegenda com os vereditos novos", () => {
  const fala = { classe: "fala" as const, medida: MEDIDA_FALA };
  it("toda falha segura, qualquer que seja a causa", () => {
    expect(deveSegurarSemLegenda({ kind: "falhou", motivo: "x", causa: "extracao" }, true)).toBe(true);
    expect(
      deveSegurarSemLegenda({ kind: "falhou", motivo: "x", causa: "fala-sem-legenda", fala }, true)
    ).toBe(true);
  });
  it("TWEET_REEL_SUBTITLES_REQUIRED=off continua liberando (escolha antiga do dono)", () => {
    expect(deveSegurarSemLegenda({ kind: "falhou", motivo: "x", causa: "extracao" }, false)).toBe(false);
  });
  it("'sem fala' e legendas não seguram, com ou sem a medida", () => {
    expect(
      deveSegurarSemLegenda(
        { kind: "sem-fala", fala: { classe: "sem-fala", medida: MEDIDA_MUSICA } },
        true
      )
    ).toBe(false);
    expect(deveSegurarSemLegenda({ kind: "legendas", cues: [], fala }, true)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 6b. Para onde vai o candidato quando a legenda falha (revisão do 2b)
// ════════════════════════════════════════════════════════════════════════════
// "falhou" com `causa` se repete igual a cada rodada: devolver o candidato a
// 'new', como na falha passageira do M-240, fazia o picker escolhê-lo para
// sempre. A prova com a task de verdade é o assemble-tweet-reel-legenda.test.ts;
// aqui fica a função pura.
describe("fase 14 (2b, revisão) — destinoDaLegendaQueFalhou", () => {
  const fala = { classe: "fala" as const, medida: MEDIDA_FALA };
  const FALA_SEM_LEGENDA: LegendaVeredito = {
    kind: "falhou",
    causa: "fala-sem-legenda",
    motivo: "o detector mediu fala e a transcrição respondeu \"sem fala\" nas duas tentativas",
    fala,
  };
  const EXTRACAO: LegendaVeredito = {
    kind: "falhou",
    causa: "extracao",
    motivo: "o clipe tem faixa de áudio, mas a extração falhou (ffmpeg)",
  };
  const PASSAGEIRA: LegendaVeredito = { kind: "falhou", motivo: "gemini-2.5-flash: 503", fala };

  it("falha passageira (sem causa) → devolve à fila com o motivo do Gemini, nas duas filas (M-240)", () => {
    for (const manual of [false, true]) {
      expect(destinoDaLegendaQueFalhou(PASSAGEIRA, { manual, obrigatoria: true })).toEqual({
        acao: "devolver",
        motivo: "gemini-2.5-flash: 503",
      });
    }
  });

  it("fila automática + falha com causa → ENCERRA, com o motivo e a saída para o humano", () => {
    expect(destinoDaLegendaQueFalhou(FALA_SEM_LEGENDA, { manual: false, obrigatoria: true })).toEqual({
      acao: "encerrar",
      causa: "fala-sem-legenda",
      motivo:
        'A legenda em português não saiu: o detector mediu fala e a transcrição respondeu "sem fala" nas duas tentativas. ' +
        "Por isso o reel não vai ao ar sozinho. Para usar mesmo assim, cole o link de novo no radar e monte pelo botão: " +
        "o reel entra na fila de aprovação com um aviso.",
    });
    expect(destinoDaLegendaQueFalhou(EXTRACAO, { manual: false, obrigatoria: true })).toEqual({
      acao: "encerrar",
      causa: "extracao",
      motivo:
        "O áudio do vídeo não pôde ser lido: o clipe tem faixa de áudio, mas a extração falhou (ffmpeg). " +
        "Por isso o reel não vai ao ar sozinho. Para usar mesmo assim, cole o link de novo no radar e monte pelo botão: " +
        "o reel entra na fila de aprovação com um aviso.",
    });
  });

  it("clique manual + falha com causa → MONTA com o aviso que o painel mostra ('[Editor')", () => {
    expect(destinoDaLegendaQueFalhou(FALA_SEM_LEGENDA, { manual: true, obrigatoria: true })).toEqual({
      acao: "montar-com-aviso",
      causa: "fala-sem-legenda",
      aviso:
        '[Editor de montagem] A legenda em português não saiu: o detector mediu fala e a transcrição respondeu "sem fala" nas duas tentativas. ' +
        "O reel foi montado SEM legenda. Assista à prévia antes de aprovar — se a fala fizer falta para entender o vídeo, descarte.",
    });
    const extracao = destinoDaLegendaQueFalhou(EXTRACAO, { manual: true, obrigatoria: true });
    expect(extracao.acao).toBe("montar-com-aviso");
    expect(extracao.acao === "montar-com-aviso" && extracao.causa).toBe("extracao");
    expect(extracao.acao === "montar-com-aviso" && extracao.aviso).toMatch(
      /^\[Editor de montagem\] O áudio do vídeo não pôde ser lido: .+ montado SEM legenda/
    );
  });

  it("legenda não obrigatória (TWEET_REEL_SUBTITLES_REQUIRED=off) → segue, qualquer que seja a falha", () => {
    for (const veredito of [FALA_SEM_LEGENDA, EXTRACAO, PASSAGEIRA]) {
      for (const manual of [false, true]) {
        expect(destinoDaLegendaQueFalhou(veredito, { manual, obrigatoria: false })).toEqual({
          acao: "seguir",
        });
      }
    }
  });

  it("sem `obrigatoria`, vale a flag TWEET_REEL_SUBTITLES_REQUIRED (default ligada)", () => {
    delete process.env.TWEET_REEL_SUBTITLES_REQUIRED;
    expect(destinoDaLegendaQueFalhou(EXTRACAO, { manual: false }).acao).toBe("encerrar");
    process.env.TWEET_REEL_SUBTITLES_REQUIRED = "off";
    expect(destinoDaLegendaQueFalhou(EXTRACAO, { manual: false }).acao).toBe("seguir");
  });

  it("legendas prontas e 'sem fala' → segue (nada a segurar)", () => {
    for (const manual of [false, true]) {
      expect(destinoDaLegendaQueFalhou({ kind: "legendas", cues: [], fala }, { manual, obrigatoria: true })).toEqual({
        acao: "seguir",
      });
      expect(destinoDaLegendaQueFalhou({ kind: "sem-fala" }, { manual, obrigatoria: true })).toEqual({
        acao: "seguir",
      });
    }
  });

  it("ponta a ponta com a matriz: os dois vereditos novos encerram; Gemini fora do ar devolve; só música segue", async () => {
    const destino = async (opts: Parameters<typeof montagem>[0]) =>
      destinoDaLegendaQueFalhou((await montagem(opts)).veredito, { manual: false, obrigatoria: true });
    // fala medida + "sem fala" duas vezes
    const semLegenda = await destino({ roteiro: ["S", "S"] });
    expect(semLegenda.acao).toBe("encerrar");
    expect(semLegenda.acao === "encerrar" && semLegenda.motivo).toContain(
      "71,3 s de fala (86% das janelas), p_max 1,00, maior sequência 5,8 s"
    );
    // faixa de áudio que não extrai
    expect((await destino({ roteiro: [], extracao: "null", faixa: "sim" })).acao).toBe("encerrar");
    // fala medida + Gemini fora do ar nas duas tentativas: passageiro
    expect(await destino({ roteiro: ["F", "F"] })).toEqual({ acao: "devolver", motivo: "motivo-2" });
    // detector indisponível + Gemini fora do ar: o M-240 de sempre
    expect(await destino({ roteiro: ["F", "F"], medida: null })).toEqual({
      acao: "devolver",
      motivo: "motivo-2",
    });
    // só música + Gemini fora do ar: nada a legendar
    expect(await destino({ roteiro: ["F"], medida: MEDIDA_MUSICA })).toEqual({ acao: "seguir" });
  });

  it("o motivo de encerrar cabe no fail_reason (500 caracteres) mesmo com a maior medida", async () => {
    // A montagem corta o fail_reason em 500: a saída para o humano (o fim da
    // frase) não pode ficar de fora.
    const maior: SpeechMeasure = {
      speechSeconds: 900,
      ratio: 1,
      longestRun: 900,
      pMax: 1,
      segments: [{ start: 0, end: 900 }],
    };
    const { veredito } = await montagem({ roteiro: ["S", "S"], medida: maior });
    const d = destinoDaLegendaQueFalhou(veredito, { manual: false, obrigatoria: true });
    expect(d.acao).toBe("encerrar");
    expect(d.acao === "encerrar" && d.motivo.length).toBeLessThanOrEqual(500);
    expect(d.acao === "encerrar" && d.motivo.endsWith("com um aviso.")).toBe(true);
    const extracao = destinoDaLegendaQueFalhou(
      (await montagem({ roteiro: [], extracao: "null", faixa: "sim" })).veredito,
      { manual: false, obrigatoria: true }
    );
    expect(extracao.acao === "encerrar" && extracao.motivo.length).toBeLessThanOrEqual(500);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 7. Guarda estática: o detector não vaza para fora do tweet-reel
// ════════════════════════════════════════════════════════════════════════════
// Lê os arquivos como texto (padrão do env-example-contract e do
// gemini-overload-callers). A geração de conteúdo dos clientes do SaaS e os
// posts manuais não importam nada daqui; quem passar a importar quebra este
// teste e precisa justificar. A geometria (3a) e a abertura no resultado (3c)
// entram nas listas quando existirem.
// Fase 14 (2c) — o extrator de quadros da conferência visual
// (tweet-reel-keyframes.ts) passou a usar a sonda: é da montagem do tweet-reel
// e só roda para a conta do dono (guarda própria em visual-qa-radar-clip.test.ts).
// Fase 14 (3a) — a geometria v2 (tweet-reel-layout.ts) sonda o tamanho do clipe:
// é da montagem do tweet-reel e só roda para a conta do dono com
// TWEET_REEL_LAYOUT=v2 (guarda própria em tweet-reel-layout.test.ts).
// Fase 14 (3c) — a abertura no resultado (tweet-reel-abertura.ts) lê os trechos
// de fala que a legenda mediu e desloca as telas dela (importa só TIPOS dos
// dois módulos; não roda o detector nem fala com a transcrição): é da montagem
// do tweet-reel e só a fila automática do dono, com TWEET_REEL_COLD_OPEN=on,
// manda o pedido (guarda própria em assemble-tweet-reel-abertura.test.ts).
describe("fase 14 (2b) — só o caminho do tweet-reel usa o detector de fala", () => {
  const RAIZ = process.cwd();

  function arquivosTs(dir: string): string[] {
    const out: string[] = [];
    for (const nomeDoArquivo of readdirSync(dir)) {
      if (nomeDoArquivo === "node_modules" || nomeDoArquivo === "__tests__") continue;
      const caminho = join(dir, nomeDoArquivo);
      if (statSync(caminho).isDirectory()) out.push(...arquivosTs(caminho));
      else if (nomeDoArquivo.endsWith(".ts") && !nomeDoArquivo.endsWith(".test.ts")) out.push(caminho);
    }
    return out;
  }

  /** Remove linhas que são só comentário (// ... ou * ... de bloco JSDoc). */
  const semComentarios = (src: string) =>
    src
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");

  const quemCasa = (padrao: RegExp) =>
    ["src", "trigger"]
      .flatMap((dir) => arquivosTs(join(RAIZ, dir)))
      .filter((arquivo) => padrao.test(semComentarios(readFileSync(arquivo, "utf8"))))
      .map((arquivo) => relative(RAIZ, arquivo).replace(/\\/g, "/"))
      .sort();

  it("lista fechada de quem importa speech-check.ts e media-probe.ts", () => {
    expect(quemCasa(/["'][^"']*\/speech-check\.js["']/)).toEqual([
      "src/media/tweet-reel-abertura.ts",
      "src/media/tweet-reel-subtitles.ts",
    ]);
    expect(quemCasa(/["'][^"']*\/media-probe\.js["']/)).toEqual([
      "src/media/speech-check.ts",
      "src/media/tweet-reel-keyframes.ts",
      "src/media/tweet-reel-layout.ts",
      "src/media/tweet-reel-subtitles.ts",
    ]);
  });

  it("só o tweet-reel-subtitles roda o detect_speech.py", () => {
    expect(quemCasa(/detect_speech\.py/)).toEqual(["src/media/tweet-reel-subtitles.ts"]);
  });

  it("lista fechada de quem importa o tweet-reel-subtitles (tudo do tweet-reel)", () => {
    expect(quemCasa(/["'][^"']*\/tweet-reel-subtitles\.js["']/)).toEqual([
      "src/media/tweet-reel-abertura.ts",
      "src/media/tweet-reel-builder.ts",
      "src/media/tweet-reel-end-card.ts",
      "trigger/assemble-tweet-reel.ts",
    ]);
  });

  it("a opção de trechos do detector só é passada à transcrição pelo tweet-reel-subtitles", () => {
    expect(quemCasa(/\btrechosDeFala\s*:/)).toEqual(["src/media/tweet-reel-subtitles.ts"]);
  });

  it("só a montagem do tweet-reel decide o destino da legenda que falhou (revisão do 2b)", () => {
    expect(quemCasa(/\bdestinoDaLegendaQueFalhou\b/)).toEqual([
      "src/media/tweet-reel-subtitles.ts",
      "trigger/assemble-tweet-reel.ts",
    ]);
  });
});
