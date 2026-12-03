// src/generation/__tests__/tweet-reel-transcript-reserva.test.ts
//
// Fase 14 (2d) — RESERVA MEDIDA PARA A LEGENDA QUEIMADA DO TWEET-REEL.
//
// ── O QUE FOI MEDIDO (01/12/2026, sessão principal) ────────────────────────
// Sincronia da legenda queimada (TWEET_REEL_SUBTITLE_PROMPT, temperatura 0,
// FLAC mono 16 kHz) contra as palavras do Whisper local (faster-whisper small),
// em 4 reels reais da conta com fala em inglês: Embo (83 s), OpenWorks (166 s),
// GPT-Rosalind (84 s) e RSA (36 s). Desvio do início de cada legenda em relação
// à fala, mediana/p90 em segundos (a medida tem ~1 s de ruído):
//   gemini-2.5-flash (primário)        0,8/1,3 · 1,4/4,1 · 1,7/4,0 · 0,7/1,3
//   gemini-3.1-flash-lite (esta)       1,0/2,3 · 1,4/3,4 · 1,0/3,2 · 0,9/3,3
//   gemini-2.5-flash-lite (a geral)    3,4/7,8 · 2,6/5,1 · 2,4/4,1 · 0,8/1,9
// A reserva geral atrasa até ~8 s e inventa tempo depois do fim da fala. O
// 3.1-flash-lite fica no tempo do primário (conferido a olho nos 4), responde
// em 4 a 12 s e devolve segmentos mais longos (até 11 s, alguns acima de 80
// caracteres).
//
// O que este arquivo trava:
//   1. a legenda queimada usa a reserva PRÓPRIA (GEMINI_TRANSCRIBE_FALLBACK_MODEL,
//      default gemini-3.1-flash-lite) nos dois caminhos que chegam à reserva:
//      sobrecarga (2a) e cota (M-222); a regra do "sem fala" do 2a continua e,
//      desde a revisão do 2d, vale também no caminho de cota (o primaryFirst e
//      o resto da regra estão em gemini-overload-callers);
//   2. a env: outro modelo, volta ao comportamento de antes e "" (sem reserva);
//   3. ninguém mais muda de reserva: legenda do post, juiz da descoberta,
//      conferência visual do clipe, transcrição do talking-head e geração de
//      clientes;
//   4. os segmentos longos da reserva viram telas legíveis (segmentsToCues);
//   5. revisão do 2d: a reserva que o Gemini RECUSA (400/403/404) sai no log
//      como erro e não deixa a legenda pior que sem reserva.
//
// SDK do Gemini mockado (padrão do gemini-overload-callers): nenhuma chamada
// real, nenhum ffmpeg, nenhum Python.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ClientConfig } from "../../schemas/client-config.js";

const { getModelMock } = vi.hoisted(() => ({ getModelMock: vi.fn() }));

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(cfg: { model: string }) {
      return getModelMock(cfg);
    }
  },
}));

import {
  GEMINI_FALLBACK_MODEL,
  GEMINI_PRIMARY_MODEL,
  resetQuotaCircuit,
  setQuotaSleeper,
} from "../model-fallback.js";
import {
  classificaRespostaLegenda,
  modeloReservaDaLegenda,
  MODELO_RESERVA_DA_LEGENDA_PADRAO,
  transcreverFalaDoClipe,
  type SubtitleSegment,
} from "../tweet-reel-transcript.js";
import { generateTweetReelCopyDetailed } from "../tweet-reel-copy.js";
import { judgeAndPhraseBatch } from "../../intelligence/radar-phrase.js";
import { RADAR_CLIP_MODEL, reviewRadarClip } from "../visual-qa.js";
import { generateContent, transcribeAudioWithTimestamps } from "../gemini-client.js";
import {
  destinoDaLegendaQueFalhou,
  prepareTweetReelSubtitles,
  segmentsToCues,
  SUBTITLE_MAX_LINE_CHARS,
  type SubtitleCue,
} from "../../media/tweet-reel-subtitles.js";
import type { SpeechMeasure } from "../../media/speech-check.js";

/** 503 do SDK por duck typing (o formato medido em produção, item 2a). */
function sobrecarga(): Error {
  const err = new Error(
    "[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent: [503 Service Unavailable] This model is currently overloaded. Please try again later."
  ) as Error & { status: number };
  err.status = 503;
  return err;
}

/** 429 por minuto, sem errorDetails: a escada de cota espera o teto de 45 s. */
function cota(): Error {
  return new Error("[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded");
}

/** 429 de cota DIÁRIA (M-222): o QuotaFailure traz um quotaId "...PerDay...". */
function cotaDiaria(): Error {
  const err = new Error(
    "[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded"
  ) as Error & { status: number; errorDetails: unknown[] };
  err.status = 429;
  err.errorDetails = [
    {
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
    },
  ];
  return err;
}

/**
 * Recusa do Gemini (revisão do 2d), no formato do GoogleGenerativeAIFetchError:
 * `status` numérico e a mensagem da API — 404 é o que volta para um modelo com
 * nome errado ou aposentado.
 */
function recusa(status: 400 | 403 | 404, modelo: string = MODELO_RESERVA_DA_LEGENDA_PADRAO): Error {
  const textos = {
    400: "[400 Bad Request] Request contains an invalid argument.",
    403: "[403 Forbidden] The caller does not have permission",
    404: `[404 Not Found] models/${modelo} is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`,
  };
  const err = new Error(
    `[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent: ${textos[status]}`
  ) as Error & { status: number };
  err.status = status;
  return err;
}

/** Modelos pedidos ao SDK, na ordem das chamadas. */
let chamadas: string[] = [];
/** Esperas pedidas (o sleeper registrado não espera de verdade). */
let sleeper: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>;
const esperas = () => sleeper.mock.calls.map(([ms]) => ms);

/** SDK falso: `responder` decide, por modelo, o texto devolvido ou o erro lançado. */
function sdk(responder: (model: string) => string | Error): void {
  getModelMock.mockImplementation((cfg: { model: string }) => ({
    generateContent: async () => {
      chamadas.push(cfg.model);
      const r = responder(cfg.model);
      if (r instanceof Error) throw r;
      return { response: { text: () => r } };
    },
  }));
}

/** Mesmo default do tweet-reel-transcript e do gemini-client (override do W-41). */
const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL ?? "gemini-2.5-flash";
/** A reserva da legenda queimada, sem a env: o modelo medido. */
const RESERVA = MODELO_RESERVA_DA_LEGENDA_PADRAO;
const AUDIO = Buffer.from("fLaC-fake");
const LEGENDAS = JSON.stringify({
  segments: [{ start: "00:00", end: "00:02", text: "Isso é incrível" }],
});
const SEM_FALA = JSON.stringify({ segments: [] });
const LEGENDADO = {
  kind: "legendas",
  segments: [{ start: 0, end: 2, text: "Isso é incrível" }],
} as const;

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  chamadas = [];
  getModelMock.mockReset();
  resetQuotaCircuit();
  sleeper = vi.fn(async (_ms: number) => {});
  setQuotaSleeper(sleeper);
  process.env.GEMINI_API_KEY = "chave-de-teste";
  delete process.env.GEMINI_OVERLOAD_RETRY;
  delete process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  setQuotaSleeper(null);
  resetQuotaCircuit();
  process.env = { ...ENV_ORIGINAL };
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════════════
// 1. A legenda queimada chama a reserva dela
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2d) — a legenda queimada tem reserva própria", () => {
  it("sem a env, a reserva é o gemini-3.1-flash-lite medido — não a reserva geral do motor", () => {
    expect(MODELO_RESERVA_DA_LEGENDA_PADRAO).toBe("gemini-3.1-flash-lite");
    expect(modeloReservaDaLegenda()).toBe("gemini-3.1-flash-lite");
    expect(modeloReservaDaLegenda()).not.toBe(GEMINI_FALLBACK_MODEL);
    expect(modeloReservaDaLegenda()).not.toBe(TRANSCRIBE_MODEL);
  });

  it("sobrecarga (2a): primário 503 → a reserva da legenda na hora", async () => {
    sdk((model) => (model === RESERVA ? LEGENDAS : sobrecarga()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(sleeper).not.toHaveBeenCalled();
  });

  it("cota diária (M-222): primário sem cota hoje → a reserva da legenda, sem espera", async () => {
    sdk((model) => (model === RESERVA ? LEGENDAS : cotaDiaria()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(sleeper).not.toHaveBeenCalled();

    // A próxima legenda do processo pula o primário (disjuntor do M-222) e vai
    // direto à reserva DELA.
    chamadas = [];
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([RESERVA]);
  });

  it("cota por minuto (M-222): 429 → 45 s → 429 → a reserva da legenda", async () => {
    sdk((model) => (model === RESERVA ? LEGENDAS : cota()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, RESERVA]);
    expect(esperas()).toEqual([45_000]);
  });

  it("GEMINI_OVERLOAD_RETRY=off desliga só a sobrecarga (2a): a cota continua indo para a reserva da legenda", async () => {
    process.env.GEMINI_OVERLOAD_RETRY = "off";
    sdk((model) => (model === RESERVA ? LEGENDAS : sobrecarga()));
    expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL]);

    chamadas = [];
    sdk((model) => (model === RESERVA ? LEGENDAS : cotaDiaria()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
  });

  it("a reserva geral sem cota hoje (gasta pela geração de clientes) não tira a reserva da legenda", async () => {
    // Antes do 2d a legenda dividia a cota diária com a geração de clientes: sem
    // cota nos dois modelos gerais, o disjuntor do M-222 negava a legenda sem
    // tentar e o reel ficava segurado.
    sdk((model) => (model === RESERVA ? LEGENDAS : cotaDiaria()));
    const cliente = await generateContent(CLIENTE).then(
      () => "gerou",
      () => "falhou"
    );
    expect(cliente).toBe("falhou");
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);

    chamadas = [];
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual(
      TRANSCRIBE_MODEL === GEMINI_PRIMARY_MODEL ? [RESERVA] : [TRANSCRIBE_MODEL, RESERVA]
    );
  });

  it("regra do 2a: primário sobrecarregado + 'sem fala' da reserva → 'falhou', com o motivo", async () => {
    sdk((model) => (model === RESERVA ? SEM_FALA : sobrecarga()));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    if (r.kind === "falhou") {
      expect(r.motivo).toBe(
        `${RESERVA} respondeu "sem fala" no lugar do ${TRANSCRIBE_MODEL}, que recusou por sobrecarga — ` +
          'o "sem fala" da reserva não foi medido; veredito não confirmado'
      );
    }
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
  });

  // Revisão do 2d — antes, a reserva da cota era a geral, cuja cota diária a
  // geração de clientes também gasta: sem cota nela, a legenda falhava e o
  // candidato voltava à fila. Com o pool próprio, ela responde, e o "sem fala"
  // dela (nunca medido) liberava o reel ou encerrava o candidato.
  // Revisão da integração das Etapas 1 e 2 — só a cota do DIA leva a marca
  // `semCota` (a montagem não conta a falha); a cota por minuto passa em
  // segundos e segue contada, como o "erro-api" da conferência visual.
  it.each([
    ["cota diária", cotaDiaria, [TRANSCRIBE_MODEL, RESERVA], [], { semCota: true }],
    ["cota por minuto", cota, [TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, RESERVA], [45_000], {}],
  ] as const)(
    "revisão do 2d: a reserva alcançada pela %s também não libera o reel com 'sem fala' → 'falhou'",
    async (_nome, erro, sequencia, esperado, marca) => {
      sdk((model) => (model === RESERVA ? SEM_FALA : erro()));
      const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
      expect(r).toEqual({
        kind: "falhou",
        motivo:
          `${RESERVA} respondeu "sem fala" no lugar do ${TRANSCRIBE_MODEL}, que estava sem cota — ` +
          'o "sem fala" da reserva não foi medido; veredito não confirmado',
        ...marca,
      });
      expect(chamadas).toEqual(sequencia);
      expect(esperas()).toEqual(esperado);
    }
  );

  // O mesmo caso na montagem, com o detector de fala local (matriz do 2b): o
  // primário está sem cota o dia todo, e as tentativas vão à reserva, que diz
  // "sem fala". Medidas do detector no formato real (as do 2b).
  describe("revisão do 2d — 'sem fala' da reserva na cota, com o detector de fala local", () => {
    const MUSICA: SpeechMeasure = { speechSeconds: 0, ratio: 0, longestRun: 0, pMax: 0.0551, segments: [] };
    const DUVIDOSA: SpeechMeasure = {
      speechSeconds: 1.6,
      ratio: 0.03,
      longestRun: 0.512,
      pMax: 0.93,
      segments: [{ start: 4, end: 5.1 }],
    };
    const FALA: SpeechMeasure = {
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
    const montagem = (medida: SpeechMeasure) =>
      prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe-2d-cota.mp4",
        maxSeconds: 300,
        jobId: "reserva-2d-cota",
        extrair: async () => AUDIO,
        dormir: async () => {},
        detectar: async () => medida,
      });
    const naFilaAutomatica = { manual: false, obrigatoria: true };

    beforeEach(() => sdk((model) => (model === RESERVA ? SEM_FALA : cotaDiaria())));

    it("detector 'sem-fala' (só música): o reel segue sem legenda, como antes", async () => {
      const v = await montagem(MUSICA);
      expect(v.kind).toBe("sem-fala");
      expect(v.fala?.classe).toBe("sem-fala");
      expect(destinoDaLegendaQueFalhou(v, naFilaAutomatica)).toEqual({ acao: "seguir" });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    });

    // Revisão da integração das Etapas 1 e 2 — a volta à fila leva a marca da
    // cota do DIA até a montagem, que então NÃO conta a falha (legend_failures).
    const MOTIVO_SEM_COTA =
      `${RESERVA} respondeu "sem fala" no lugar do ${TRANSCRIBE_MODEL}, que estava sem cota — ` +
      'o "sem fala" da reserva não foi medido; veredito não confirmado';

    it("detector 'duvidoso': o candidato volta à fila (antes, o reel saía sem legenda) — com a marca da cota do dia", async () => {
      const v = await montagem(DUVIDOSA);
      expect(v.kind).toBe("falhou");
      expect(v.fala?.classe).toBe("duvidoso");
      expect(v.kind === "falhou" && v.semCota).toBe(true);
      expect(destinoDaLegendaQueFalhou(v, naFilaAutomatica)).toEqual({
        acao: "devolver",
        motivo: MOTIVO_SEM_COTA,
        semCota: true,
      });
      // No clique manual a falha sem `causa` também volta à fila, com a marca.
      expect(destinoDaLegendaQueFalhou(v, { manual: true, obrigatoria: true })).toEqual({
        acao: "devolver",
        motivo: MOTIVO_SEM_COTA,
        semCota: true,
      });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, RESERVA]);
    });

    it("detector 'fala': o candidato volta à fila para o primário (antes, era encerrado com 'fala-sem-legenda') — com a marca da cota do dia", async () => {
      const v = await montagem(FALA);
      expect(v.kind).toBe("falhou");
      expect(v.fala?.classe).toBe("fala");
      expect(v.kind === "falhou" && v.causa).toBeFalsy();
      expect(v.kind === "falhou" && v.semCota).toBe(true);
      expect(destinoDaLegendaQueFalhou(v, naFilaAutomatica)).toEqual({
        acao: "devolver",
        motivo: MOTIVO_SEM_COTA,
        semCota: true,
      });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, RESERVA]);
    });

    it("detector indisponível e TWEET_REEL_SPEECH_CHECK=off (o rollback do 2b): a mesma volta à fila, com a marca da cota do dia", async () => {
      const indisponivel = await prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe-2d-cota.mp4",
        maxSeconds: 300,
        jobId: "reserva-2d-cota-sem-detector",
        extrair: async () => AUDIO,
        dormir: async () => {},
        detectar: async () => null,
      });
      expect(indisponivel).toEqual({ kind: "falhou", motivo: MOTIVO_SEM_COTA, semCota: true });

      process.env.TWEET_REEL_SPEECH_CHECK = "off";
      resetQuotaCircuit();
      chamadas = [];
      const desligado = await prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe-2d-cota.mp4",
        maxSeconds: 300,
        jobId: "reserva-2d-cota-off",
        extrair: async () => AUDIO,
        dormir: async () => {},
        detectar: async () => {
          throw new Error("com a flag off o detector nem é chamado");
        },
      });
      expect(desligado).toEqual({ kind: "falhou", motivo: MOTIVO_SEM_COTA, semCota: true });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, RESERVA]);
    });

    it("vale a ÚLTIMA tentativa: sem cota na 1ª e resposta fora do contrato na 2ª → volta à fila SEM a marca (é contada)", async () => {
      let respostasDaReserva = 0;
      sdk((model) => {
        if (model !== RESERVA) return cotaDiaria();
        return respostasDaReserva++ === 0 ? SEM_FALA : "isto não é JSON";
      });
      const v = await montagem(DUVIDOSA);
      expect(v).toMatchObject({ kind: "falhou", motivo: "resposta não é JSON" });
      expect(v).not.toHaveProperty("semCota");
      expect(destinoDaLegendaQueFalhou(v, naFilaAutomatica)).toEqual({
        acao: "devolver",
        motivo: "resposta não é JSON",
      });
    });

    it("vale a ÚLTIMA tentativa: fora do contrato na 1ª (o primário respondeu) e sem cota na 2ª → a marca vai", async () => {
      let chamadasAoPrimario = 0;
      sdk((model) => {
        if (model === RESERVA) return SEM_FALA;
        return chamadasAoPrimario++ === 0 ? "isto não é JSON" : cotaDiaria();
      });
      const v = await montagem(DUVIDOSA);
      expect(v).toMatchObject({ kind: "falhou", motivo: MOTIVO_SEM_COTA, semCota: true });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, RESERVA]);
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 1b. Revisão da integração das Etapas 1 e 2 — a marca `semCota`
// ════════════════════════════════════════════════════════════════════════════
// A montagem conta a falha passageira da legenda (legend_failures; com 3 o
// vídeo sai da fila automática para sempre). Num dia em que o primário fica
// sem a cota do DIA, contar tirava da fila os melhores candidatos sem defeito
// nenhum. A marca diz à montagem que a falha foi a cota do dia — e só ela: a
// mesma régua do "sem-cota" da conferência visual (429 "PerDay" ou o erro do
// disjuntor do M-222).
describe("revisão da integração das Etapas 1 e 2 — a marca 'semCota' é só da cota do DIA", () => {
  it("o primário pulado pelo disjuntor (sem cota hoje, visto por outra chamada do processo) também marca", async () => {
    sdk((model) => (model === RESERVA ? LEGENDAS : cotaDiaria()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);

    // Mesma rodada, outra chamada: o primário nem é chamado (disjuntor do M-222).
    chamadas = [];
    sdk((model) => (model === RESERVA ? SEM_FALA : cotaDiaria()));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([RESERVA]);
    expect(r).toMatchObject({ kind: "falhou", semCota: true });
  });

  it("os dois modelos sem a cota do dia: 'falhou' com a marca — e a chamada seguinte, que o disjuntor nega sem chamar ninguém, também", async () => {
    sdk(() => cotaDiaria());
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(r).toMatchObject({ kind: "falhou", semCota: true });

    chamadas = [];
    const negada = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([]);
    expect(negada.kind === "falhou" && negada.motivo).toContain("cota diária esgotada");
    expect(negada).toMatchObject({ kind: "falhou", semCota: true });
  });

  it("sobrecarga e DEPOIS a cota do dia no primário, na mesma chamada: sem a marca (o motivo é a sobrecarga); a tentativa seguinte, já no disjuntor, leva a marca", async () => {
    // primário 503 → reserva 503 → 15 s → primário 429 do dia → 45 s → reserva "sem fala"
    let chamadasAoPrimario = 0;
    let chamadasAReserva = 0;
    sdk((model) => {
      if (model === RESERVA) return chamadasAReserva++ === 0 ? sobrecarga() : SEM_FALA;
      return chamadasAoPrimario++ === 0 ? sobrecarga() : cotaDiaria();
    });
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL, RESERVA]);
    expect(esperas()).toEqual([15_000, 45_000]);
    expect(r.kind === "falhou" && r.motivo).toContain("recusou por sobrecarga");
    expect(r).not.toHaveProperty("semCota");

    // A tentativa seguinte do mesmo processo (a 2ª da montagem): o primário está
    // no disjuntor do M-222, e a falha que fica para a montagem leva a marca.
    chamadas = [];
    const seguinte = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([RESERVA]);
    expect(seguinte).toMatchObject({ kind: "falhou", semCota: true });
  });

  it("primário sem a cota do dia + um soluço de sobrecarga na reserva antes do 'sem fala': marca (quem tirou o primário foi a cota)", async () => {
    let recusasDaReserva = 1;
    sdk((model) => {
      if (model !== RESERVA) return cotaDiaria();
      return recusasDaReserva-- > 0 ? sobrecarga() : SEM_FALA;
    });
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toMatchObject({
      kind: "falhou",
      semCota: true,
    });
  });

  it.each<[string, (model: string) => string | Error]>([
    ["primário sobrecarregado + 'sem fala' da reserva", (m) => (m === RESERVA ? SEM_FALA : sobrecarga())],
    ["cota por minuto no primário + 'sem fala' da reserva", (m) => (m === RESERVA ? SEM_FALA : cota())],
    [
      "cota por minuto e DEPOIS sobrecarga no primário + 'sem fala' da reserva",
      (() => {
        let n = 0;
        return (m: string) => (m === RESERVA ? SEM_FALA : n++ === 0 ? cota() : sobrecarga());
      })(),
    ],
    ["cota por minuto nos dois modelos até o fim", () => cota()],
    ["os dois sobrecarregados até o fim da escada", () => sobrecarga()],
    ["primário sem a cota do dia + reserva RECUSADA (404: configuração)", (m) => (m === RESERVA ? recusa(404) : cotaDiaria())],
    ["primário sem a cota do dia + reserva respondendo fora do contrato", (m) => (m === RESERVA ? "nada de JSON" : cotaDiaria())],
  ])("sem a marca (a falha é contada): %s", async (_caso, responder) => {
    sdk(responder);
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    expect(r).not.toHaveProperty("semCota");
  });

  it("sem chave da API e áudio acima do teto: sem a marca", async () => {
    sdk(() => cotaDiaria());
    delete process.env.GEMINI_API_KEY;
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual({
      kind: "falhou",
      motivo: "GEMINI_API_KEY ausente",
    });
    process.env.GEMINI_API_KEY = "chave-de-teste";
    const grande = Buffer.alloc(15 * 1024 * 1024 + 1);
    expect(await transcreverFalaDoClipe(grande, "audio/flac")).not.toHaveProperty("semCota");
    expect(chamadas).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 2. A env GEMINI_TRANSCRIBE_FALLBACK_MODEL
// ════════════════════════════════════════════════════════════════════════════
describe("fase 14 (2d) — GEMINI_TRANSCRIBE_FALLBACK_MODEL", () => {
  const OUTRA = "gemini-reserva-de-teste";

  it.each([
    ["sobrecarga", sobrecarga],
    ["cota diária", cotaDiaria],
  ] as const)("outro modelo na env vira a reserva da legenda (%s)", async (_nome, erro) => {
    process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = OUTRA;
    sdk((model) => (model === OUTRA ? LEGENDAS : erro()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, OUTRA]);
  });

  it("é lida a cada chamada e sem espaços nas pontas", async () => {
    process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = `  ${OUTRA}  `;
    expect(modeloReservaDaLegenda()).toBe(OUTRA);
    sdk((model) => (model === OUTRA || model === RESERVA ? LEGENDAS : cotaDiaria()));
    await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, OUTRA]);

    chamadas = [];
    delete process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL;
    await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(chamadas).toEqual([RESERVA]); // primário sem cota hoje (disjuntor M-222)
  });

  // Volta atrás sem mexer no código: com o valor da reserva geral, a sequência
  // de chamadas, esperas e vereditos é a de antes do 2d (a do item 2a).
  describe("com o valor da reserva geral: o comportamento de antes do 2d", () => {
    beforeEach(() => {
      process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = GEMINI_FALLBACK_MODEL;
    });

    it("sobrecarga → a reserva geral na hora", async () => {
      sdk((model) => (model === GEMINI_FALLBACK_MODEL ? LEGENDAS : sobrecarga()));
      expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, GEMINI_FALLBACK_MODEL]);
      expect(sleeper).not.toHaveBeenCalled();
    });

    it("cota por minuto → 45 s → a reserva geral", async () => {
      sdk((model) => (model === GEMINI_FALLBACK_MODEL ? LEGENDAS : cota()));
      expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, GEMINI_FALLBACK_MODEL]);
      expect(esperas()).toEqual([45_000]);
    });

    it("os dois recusando por sobrecarga → a escada inteira e 'falhou'", async () => {
      sdk(() => sobrecarga());
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([
        TRANSCRIBE_MODEL,
        GEMINI_FALLBACK_MODEL,
        TRANSCRIBE_MODEL,
        GEMINI_FALLBACK_MODEL,
      ]);
      expect(esperas()).toEqual([15_000, 45_000]);
    });

    it("'sem fala' da reserva com o primário sobrecarregado → 'falhou'", async () => {
      sdk((model) => (model === GEMINI_FALLBACK_MODEL ? SEM_FALA : sobrecarga()));
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, GEMINI_FALLBACK_MODEL]);
    });
  });

  // Nos dois casos, as reservas responderiam — mas ninguém chama nenhuma.
  describe('"" = sem reserva: só o primário', () => {
    beforeEach(() => {
      process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = "";
    });

    it("sobrecarga: o primário de novo depois de 15 s e de 45 s, e então 'falhou'", async () => {
      sdk((model) =>
        model === RESERVA || model === GEMINI_FALLBACK_MODEL ? LEGENDAS : sobrecarga()
      );
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, TRANSCRIBE_MODEL]);
      expect(esperas()).toEqual([15_000, 45_000]);
    });

    it("cota diária: não há para onde ir → 'falhou' na hora", async () => {
      sdk((model) =>
        model === RESERVA || model === GEMINI_FALLBACK_MODEL ? LEGENDAS : cotaDiaria()
      );
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL]);
      expect(sleeper).not.toHaveBeenCalled();
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 3. Ninguém mais muda de reserva
// ════════════════════════════════════════════════════════════════════════════
// Conta de CLIENTE do SaaS (nada de radar/tweet-reel).
const CLIENTE: ClientConfig = {
  clientId: "cliente-de-teste",
  nicho: "fitness",
  tom: "inspirador",
  idioma: "pt-BR",
  frequencia: 3,
  modoAgendamento: "manual",
  instagram: { pageId: "123", accessTokenEnvVar: "TEST_TOKEN" },
};

describe.each([
  ["env ausente (o default medido)", undefined],
  ["env com outro modelo", "gemini-reserva-de-teste"],
] as const)("fase 14 (2d) — ninguém mais muda de reserva (%s)", (_nome, valorDaEnv) => {
  /** A reserva da legenda nesta rodada: ela responderia — mas ninguém mais pergunta a ela. */
  const reservaDaLegenda = valorDaEnv ?? RESERVA;
  beforeEach(() => {
    if (valorDaEnv === undefined) delete process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL;
    else process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = valorDaEnv;
  });

  const COPY = JSON.stringify({
    caption:
      "A OpenAI acabou de liberar o Sora de graça.\nSem lista de espera e sem assinatura.\nVocê vai testar?",
    hashtags: ["sora", "openai"],
  });
  const TWEET = {
    tweetText: "OpenAI just made Sora free for everyone. No waitlist, no subscription.",
    phrase: "O Sora agora é de graça",
    author: "@OpenAI",
    niche: "inteligência artificial",
  };
  const VEREDITO = JSON.stringify({
    items: [{ i: 1, relevant: true, phrase: "O Sora agora é de graça", note: "" }],
  });
  const CANDIDATO = [{ sourcePlatform: "x", title: "Sora is now free", author: "@openai" }];
  const CONFERENCIA = JSON.stringify({
    texto_na_tela: "pouco",
    idioma_do_texto: "en",
    entende_so_pela_imagem: true,
    apelo_visual: 8,
    classe: "demo-visual",
    quadro_do_resultado: 1,
    motivo: "Um robô dobrando roupa sozinho.",
  });
  /** A reserva da conferência é o OUTRO modelo do par (visual-qa, item 2c). */
  const RESERVA_DA_CONFERENCIA =
    RADAR_CLIP_MODEL === GEMINI_FALLBACK_MODEL ? GEMINI_PRIMARY_MODEL : GEMINI_FALLBACK_MODEL;

  /** Só `quem` e a reserva da legenda respondem; o resto recusa com `erro`. */
  const soRespondem = (quem: string, texto: string, erro: () => Error) => (model: string) =>
    model === quem || model === reservaDaLegenda ? texto : erro();

  it.each([
    ["sobrecarga", sobrecarga],
    ["cota diária", cotaDiaria],
  ] as const)("legenda do post (%s): a reserva geral", async (_n, erro) => {
    sdk(soRespondem(GEMINI_FALLBACK_MODEL, COPY, erro));
    const r = await generateTweetReelCopyDetailed(TWEET);
    expect(r.motivo).toBeNull();
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);
  });

  it.each([
    ["sobrecarga", sobrecarga],
    ["cota diária", cotaDiaria],
  ] as const)("juiz da descoberta (%s): a reserva geral", async (_n, erro) => {
    sdk(soRespondem(GEMINI_FALLBACK_MODEL, VEREDITO, erro));
    // Desde o item 1d (merge das Etapas 1 e 2) o veredito traz classe, nota e
    // `judged`; o juiz de antes (sem descobertaDoDono) deixa classe e nota vazias.
    expect(await judgeAndPhraseBatch(CANDIDATO)).toEqual([
      {
        relevant: true,
        phrase: "O Sora agora é de graça",
        note: null,
        judgeClass: null,
        judgeScore: null,
        judged: true,
      },
    ]);
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);
  });

  it.each([
    ["sobrecarga", sobrecarga],
    ["cota diária", cotaDiaria],
  ] as const)("conferência visual do clipe (%s): a reserva dela (item 2c)", async (_n, erro) => {
    sdk(soRespondem(RESERVA_DA_CONFERENCIA, CONFERENCIA, erro));
    const quadros = [0, 3, 9].map((t, i) => ({ jpeg: Buffer.from(`jpeg-${i}`), timeSeconds: t }));
    const review = await reviewRadarClip(quadros, { titulo: "Robot folds laundry" });
    expect(review?.classe).toBe("demo-visual");
    expect(review?.modelo).toBe(RESERVA_DA_CONFERENCIA);
    expect(chamadas).toEqual([RADAR_CLIP_MODEL, RESERVA_DA_CONFERENCIA]);
  });

  it("transcrição do talking-head (gemini-client): continua SEM reserva — 429, 45 s, o mesmo modelo, e o erro sobe", async () => {
    sdk((model) => (model === reservaDaLegenda ? JSON.stringify({ words: [] }) : cota()));
    await expect(transcribeAudioWithTimestamps(AUDIO, "video/mp4")).rejects.toThrow(/429/);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL]);
    expect(esperas()).toEqual([45_000]);
  });

  it("post do cliente (generateContent): a cota cai na reserva geral, como antes", async () => {
    sdk((model) => (model === reservaDaLegenda ? "{}" : cotaDiaria()));
    await expect(generateContent(CLIENTE)).rejects.toThrow(/429/);
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);
  });
});

// ── Guarda estática: só a legenda queimada lê a env da reserva dela ─────────
// Lê os arquivos como texto (padrão do env-example-contract e do
// gemini-overload-callers): quem passar a ler a env fora desta lista quebra
// aqui e precisa justificar.
describe("fase 14 (2d) — só a legenda queimada lê GEMINI_TRANSCRIBE_FALLBACK_MODEL", () => {
  const RAIZ = process.cwd();

  function arquivosTs(dir: string): string[] {
    const out: string[] = [];
    for (const nome of readdirSync(dir)) {
      if (nome === "node_modules" || nome === "__tests__") continue;
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) out.push(...arquivosTs(caminho));
      else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) out.push(caminho);
    }
    return out;
  }

  /** Remove linhas que são só comentário (// ... ou * ... de bloco JSDoc). */
  const semComentarios = (src: string) =>
    src
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");

  it("lista fechada de arquivos que leem a env", () => {
    const leem = ["src", "trigger"]
      .flatMap((dir) => arquivosTs(join(RAIZ, dir)))
      .filter((arquivo) =>
        /\bGEMINI_TRANSCRIBE_FALLBACK_MODEL\b/.test(semComentarios(readFileSync(arquivo, "utf8")))
      )
      .map((arquivo) => relative(RAIZ, arquivo).replace(/\\/g, "/"))
      .sort();
    expect(leem).toEqual(["src/generation/tweet-reel-transcript.ts"]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 4. Os segmentos longos da reserva viram telas legíveis
// ════════════════════════════════════════════════════════════════════════════
// O gemini-3.1-flash-lite ignora o "1 a 3 segundos" do prompt: na medição
// devolveu segmentos de até 11 s, alguns acima de 80 caracteres. Resposta no
// formato real (MM:SS em texto), 4 segmentos de 7 a 14 s com 90 a 142
// caracteres — fala de uma demo de robô, traduzida.
const RESPOSTA_DA_RESERVA = `{
  "segments": [
    {"start": "00:00", "end": "00:07", "text": "Na Embo, a gente está construindo o cérebro de robôs que aprendem uma tarefa nova só de ver uma pessoa fazendo uma vez."},
    {"start": "00:07", "end": "00:18", "text": "Em vez de programar cada movimento, você mostra o que quer e o robô repete com as próprias mãos, no ritmo de quem ensinou."},
    {"start": "00:18", "end": "00:27", "text": "O objetivo é levar esses robôs para casas e fábricas, onde o trabalho muda todo santo dia."},
    {"start": "00:27", "end": "00:41", "text": "Hoje ele já dobra roupa, separa peças e arruma uma bancada inteira, e cada demonstração nova deixa o modelo um pouco melhor na próxima tarefa."}
  ]
}`;

describe("fase 14 (2d) — segmentos longos da reserva → telas legíveis", () => {
  const caracteres = (c: SubtitleCue) => c.lines.join(" ").length;
  const doSegmento = (cues: readonly SubtitleCue[], s: SubtitleSegment) =>
    cues.filter((c) => c.start >= s.start - 1e-9 && c.end <= s.end + 1e-9);

  /** A montagem de verdade (M-240), só sem ffmpeg, sem detector e sem pausa. */
  const legendaDaMontagem = (maxSeconds = 300) =>
    prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-2d.mp4",
      maxSeconds,
      jobId: "reserva-2d",
      extrair: async () => AUDIO,
      dormir: async () => {},
      detectar: async () => null,
    });

  it("a fixture é do tamanho medido: 7 a 14 s e acima de 80 caracteres por segmento", () => {
    const r = classificaRespostaLegenda(RESPOSTA_DA_RESERVA);
    expect(r.kind).toBe("legendas");
    if (r.kind !== "legendas") return;
    expect(r.segments.map((s) => [s.start, s.end])).toEqual([
      [0, 7],
      [7, 18],
      [18, 27],
      [27, 41],
    ]);
    for (const s of r.segments) {
      expect(s.end - s.start).toBeGreaterThanOrEqual(7);
      expect(s.text.length).toBeGreaterThan(80);
    }
  });

  it("primário 503 → a reserva responde os segmentos longos → telas de até 2 linhas, tempo pela proporção de caracteres", async () => {
    sdk((model) => (model === RESERVA ? RESPOSTA_DA_RESERVA : sobrecarga()));
    const veredito = await legendaDaMontagem();
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(veredito.kind).toBe("legendas");
    if (veredito.kind !== "legendas") return;

    const r = classificaRespostaLegenda(RESPOSTA_DA_RESERVA);
    if (r.kind !== "legendas") throw new Error("fixture fora do contrato");
    // A montagem entrega exatamente o que o segmentsToCues faz com a resposta.
    expect(veredito.cues).toEqual(segmentsToCues(r.segments, 300));

    // Régua da casa: no máximo 34 caracteres por linha (o 3a pode baixar).
    expect(SUBTITLE_MAX_LINE_CHARS).toBeLessThanOrEqual(34);
    for (const c of veredito.cues) {
      expect(c.lines.length).toBeGreaterThanOrEqual(1);
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const linha of c.lines) expect(linha.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_CHARS);
    }

    for (const s of r.segments) {
      const telas = doSegmento(veredito.cues, s);
      // Segmento acima de 80 caracteres não cabe numa tela de 2 linhas.
      expect(telas.length).toBeGreaterThanOrEqual(2);
      // Nenhuma tela pisca (revisão do 2d): as palavras são repartidas por
      // igual entre as telas, então cada uma fica perto da média do segmento —
      // aqui, de 3,3 s a 5,7 s. De 2 em 2 linhas, sobraria 1 linha na última
      // tela sempre que o número de linhas fosse ímpar.
      const media = (s.end - s.start) / telas.length;
      for (const c of telas) {
        expect(c.end - c.start).toBeGreaterThanOrEqual(1);
        expect(c.end - c.start).toBeGreaterThanOrEqual(0.75 * media);
      }
      // O texto inteiro, na ordem, sem cortar nem repetir.
      expect(telas.flatMap((c) => c.lines).join(" ")).toBe(s.text);
      // As telas cobrem o segmento de ponta a ponta, uma emendada na outra.
      expect(telas[0].start).toBe(s.start);
      expect(telas[telas.length - 1].end).toBe(s.end);
      for (let i = 1; i < telas.length; i++) {
        expect(telas[i].start).toBeCloseTo(telas[i - 1].end, 9);
      }
      // Cada tela dura a proporção dos caracteres dela no segmento.
      const total = telas.reduce((n, c) => n + caracteres(c), 0);
      for (const c of telas) {
        expect(c.end - c.start).toBeCloseTo(((s.end - s.start) * caracteres(c)) / total, 9);
      }
    }
  });

  // Fase 14 (3a) — o mesmo teste com o teto da geometria v2 (24 caracteres por
  // linha, legenda de 58 px abaixo do vídeo): os segmentos longos da reserva
  // viram mais telas, e nenhuma pisca.
  it("geometria v2 (3a): com 24 caracteres por linha, as mesmas garantias — e mais telas por segmento", async () => {
    sdk((model) => (model === RESERVA ? RESPOSTA_DA_RESERVA : sobrecarga()));
    const veredito = await prepareTweetReelSubtitles({
      videoPath: "/tmp/clipe-3a.mp4",
      maxSeconds: 300,
      jobId: "reserva-3a",
      maxLineChars: 24,
      extrair: async () => AUDIO,
      dormir: async () => {},
      detectar: async () => null,
    });
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(veredito.kind).toBe("legendas");
    if (veredito.kind !== "legendas") return;

    const r = classificaRespostaLegenda(RESPOSTA_DA_RESERVA);
    if (r.kind !== "legendas") throw new Error("fixture fora do contrato");
    expect(veredito.cues).toEqual(segmentsToCues(r.segments, 300, 24));
    const de34 = segmentsToCues(r.segments, 300);
    expect(veredito.cues.length).toBeGreaterThan(de34.length);

    for (const c of veredito.cues) {
      expect(c.lines.length).toBeGreaterThanOrEqual(1);
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const linha of c.lines) expect(linha.length).toBeLessThanOrEqual(24);
    }
    for (const s of r.segments) {
      const telas = doSegmento(veredito.cues, s);
      // 80+ caracteres em telas de até 2 × 24: pelo menos 2 telas (120 → 3)
      expect(telas.length).toBeGreaterThanOrEqual(Math.ceil(s.text.length / 50));
      const media = (s.end - s.start) / telas.length;
      for (const c of telas) {
        expect(c.end - c.start).toBeGreaterThanOrEqual(1);
        expect(c.end - c.start).toBeGreaterThanOrEqual(0.75 * media);
      }
      expect(telas.flatMap((c) => c.lines).join(" ")).toBe(s.text);
      expect(telas[0].start).toBe(s.start);
      expect(telas[telas.length - 1].end).toBe(s.end);
      const total = telas.reduce((n, c) => n + caracteres(c), 0);
      for (const c of telas) {
        expect(c.end - c.start).toBeCloseTo(((s.end - s.start) * caracteres(c)) / total, 9);
      }
    }
  });

  // Revisão do 2d — o caso que a fixture acima não pegava: um segmento que passa
  // de 2 linhas por pouco. De 2 em 2 linhas, "código." ficava sozinho na 2ª
  // tela, por 0,78 s (segmento de 8 s, o formato da reserva) ou 0,39 s (4 s).
  it.each([
    ["00:08", 8],
    ["00:04", 4],
  ] as const)(
    "segmento que passa de 2 linhas por pouco (73 caracteres até %s): 2 telas parecidas, nenhuma pisca",
    async (fim, segundos) => {
      const texto = "Você mostra a tarefa uma vez e o robô consegue repetir sem nenhum código.";
      const resposta = JSON.stringify({ segments: [{ start: "00:00", end: fim, text: texto }] });
      sdk((model) => (model === RESERVA ? resposta : sobrecarga()));
      const veredito = await legendaDaMontagem();
      expect(veredito.kind).toBe("legendas");
      if (veredito.kind !== "legendas") return;
      expect(veredito.cues).toHaveLength(2);
      expect(veredito.cues.flatMap((c) => c.lines).join(" ")).toBe(texto);
      for (const c of veredito.cues) {
        expect(c.lines.length).toBeLessThanOrEqual(2);
        expect(c.end - c.start).toBeGreaterThanOrEqual(1);
        expect(c.end - c.start).toBeGreaterThanOrEqual(0.4 * segundos);
      }
      expect(veredito.cues[1].lines).not.toEqual(["código."]);
    }
  );

  it("o corte do reel no meio de um segmento longo: some o que passa do teto e a tela que atravessa termina nele", async () => {
    sdk((model) => (model === RESERVA ? RESPOSTA_DA_RESERVA : sobrecarga()));
    const inteiro = await legendaDaMontagem(300);
    const veredito = await legendaDaMontagem(30);
    expect(inteiro.kind).toBe("legendas");
    expect(veredito.kind).toBe("legendas");
    if (inteiro.kind !== "legendas" || veredito.kind !== "legendas") return;
    const antesDoCorte = inteiro.cues.filter((c) => c.start < 30);
    // O corte cai no meio de uma tela (a 1ª do último segmento, de 27 s a ~31,6 s).
    expect(antesDoCorte[antesDoCorte.length - 1].end).toBeGreaterThan(30);
    expect(veredito.cues).toHaveLength(antesDoCorte.length);
    expect(veredito.cues.every((c) => c.start < 30 && c.end <= 30)).toBe(true);
    expect(veredito.cues[veredito.cues.length - 1].end).toBe(30);
    expect(veredito.cues.slice(0, -1)).toEqual(antesDoCorte.slice(0, -1));
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 5. Revisão do 2d — a reserva que o Gemini RECUSA (400/403/404)
// ════════════════════════════════════════════════════════════════════════════
// O default novo só foi conferido com a chave local. Se a API recusar o nome no
// Trigger.dev (modelo aposentado ou renomeado, sem acesso), a escada do 2a
// propaga a recusa na hora: com o primário sobrecarregado, a legenda ficava
// PIOR que sem reserva (sem reserva, o primário tem a vez de novo depois de
// 15 s e de 45 s) — e nenhum erro no log apontava a env.
describe("revisão do 2d — reserva recusada pelo Gemini", () => {
  /** O console.error da recusa (o beforeEach do arquivo já o silencia). */
  const errosNoLog = () =>
    vi.mocked(console.error).mock.calls.map((args) => args.map(String).join(" "));

  /** O primário recusa por sobrecarga as N primeiras vezes e depois responde `depois`. */
  const primarioRecusa = (vezes: number, depois: string) => {
    let faltam = vezes;
    return () => (faltam-- > 0 ? sobrecarga() : depois);
  };

  it.each([400, 403, 404] as const)(
    "primário 503 → reserva HTTP %i → erro no log pedindo a env → o primário de novo → legendas",
    async (status) => {
      const primario = primarioRecusa(1, LEGENDAS);
      sdk((model) => (model === RESERVA ? recusa(status) : primario()));
      expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL]);
      expect(errosNoLog()).toEqual([
        `[tweet-reel-transcript] o Gemini recusou a reserva da legenda ${RESERVA} (HTTP ${status}) — confira GEMINI_TRANSCRIBE_FALLBACK_MODEL; tentando de novo só o ${TRANSCRIBE_MODEL}, com as esperas de 15 s e 45 s`,
      ]);
    }
  );

  it("primário 503 → reserva 404 → primário 503 → 15 s → o primário responde → legendas", async () => {
    const primario = primarioRecusa(2, LEGENDAS);
    sdk((model) => (model === RESERVA ? recusa(404) : primario()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL, TRANSCRIBE_MODEL]);
    expect(esperas()).toEqual([15_000]);
  });

  it("primário sempre 503 + reserva 404: as esperas de 15 s e 45 s no primário, e só então 'falhou' com o erro dele", async () => {
    sdk((model) => (model === RESERVA ? recusa(404) : sobrecarga()));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    if (r.kind === "falhou") {
      expect(r.motivo.startsWith(`${TRANSCRIBE_MODEL}: `)).toBe(true);
      expect(r.motivo).toContain("503");
    }
    expect(chamadas).toEqual([
      TRANSCRIBE_MODEL,
      RESERVA,
      TRANSCRIBE_MODEL,
      TRANSCRIBE_MODEL,
      TRANSCRIBE_MODEL,
    ]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("reserva quebrada nunca fica pior que sem reserva: com o mesmo 503 passageiro no primário, as duas saem com legendas", async () => {
    // A medição da revisão: sem reserva → [primário, 15 s, primário] e legendas;
    // com a reserva quebrada, antes da correção → [primário, reserva] e "falhou".
    process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = "";
    let primario = primarioRecusa(1, LEGENDAS);
    sdk((model) => (model === RESERVA ? recusa(404) : primario()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL]);

    chamadas = [];
    resetQuotaCircuit();
    delete process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL;
    primario = primarioRecusa(1, LEGENDAS);
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL]);
  });

  it("'sem fala' do primário, depois da recusa da reserva, vale", async () => {
    const primario = primarioRecusa(1, SEM_FALA);
    sdk((model) => (model === RESERVA ? recusa(404) : primario()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual({ kind: "sem-fala" });
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL]);
  });

  it("outro modelo na env, recusado: o erro no log é o dele", async () => {
    const OUTRA = "gemini-que-nao-existe";
    process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL = OUTRA;
    const primario = primarioRecusa(1, LEGENDAS);
    sdk((model) => (model === OUTRA ? recusa(404, OUTRA) : primario()));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual(LEGENDADO);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, OUTRA, TRANSCRIBE_MODEL]);
    expect(errosNoLog()).toHaveLength(1);
    expect(errosNoLog()[0]).toContain(`reserva da legenda ${OUTRA} (HTTP 404)`);
  });

  it("caminho de cota: a recusa sai no log, sem refazer — sem reserva a chamada também falharia", async () => {
    sdk((model) => (model === RESERVA ? recusa(404) : cotaDiaria()));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    if (r.kind === "falhou") expect(r.motivo).toContain(`${RESERVA}: `);
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(sleeper).not.toHaveBeenCalled();
    expect(errosNoLog()).toEqual([
      `[tweet-reel-transcript] o Gemini recusou a reserva da legenda ${RESERVA} (HTTP 404) — confira GEMINI_TRANSCRIBE_FALLBACK_MODEL`,
    ]);
  });

  it("recusa que a escada já tratou como cota não recomeça a escada: o teto de espera continua 15 s + 45 s", async () => {
    // 403 real do Gemini com credencial padrão (ADC) sem projeto de cota: a
    // mensagem fala em "quota", e o withModelFallback conta o degrau como
    // perdido em vez de propagar. Recomeçar sem a reserva somaria outros 60 s
    // de espera numa montagem que já esperou o teto.
    const semProjetoDeCota = () => {
      const err = new Error(
        `[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/${RESERVA}:generateContent: [403 Forbidden] Your application is authenticating by using local Application Default Credentials. The generativelanguage.googleapis.com API requires a quota project, which is not set by default.`
      ) as Error & { status: number };
      err.status = 403;
      return err;
    };
    sdk((model) => (model === RESERVA ? semProjetoDeCota() : sobrecarga()));
    expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA, TRANSCRIBE_MODEL, RESERVA]);
    expect(esperas()).toEqual([15_000, 45_000]);
    expect(errosNoLog()).toEqual([]);
  });

  it("erro da reserva que não é recusa (sem status HTTP) continua propagando na hora, sem erro no log (regra do 2a)", async () => {
    sdk((model) =>
      model === RESERVA ? new Error("resposta cortada no meio do JSON") : sobrecarga()
    );
    expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA]);
    expect(sleeper).not.toHaveBeenCalled();
    expect(errosNoLog()).toEqual([]);
  });

  it("primário recusado (o GEMINI_TRANSCRIBE_MODEL errado) não é caso da reserva: 'falhou' na hora, sem erro da reserva no log", async () => {
    sdk((model) => (model === RESERVA ? LEGENDAS : recusa(404, TRANSCRIBE_MODEL)));
    expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
    expect(chamadas).toEqual([TRANSCRIBE_MODEL]);
    expect(errosNoLog()).toEqual([]);
  });
});
