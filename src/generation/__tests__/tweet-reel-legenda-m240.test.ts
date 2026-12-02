// src/generation/__tests__/tweet-reel-legenda-m240.test.ts
//
// M-240 — legenda do tweet-reel: tempos em MM:SS e "falhou" não publica.
//
// ── O QUE FOI MEDIDO (24/11/2026, reels publicados no dia) ────────────────
// Pedindo start/end em segundos decimais, o Gemini esticava a escala ~1,45×:
//   Embo  — fala termina em 80,5 s (Whisper local); última legenda em 120,0 s;
//           último terço 30,2 s ATRASADO, pior caso 42,2 s.
//   OpenAI — fala até 161,1 s; última legenda em 241,4 s; último terço 61,1 s
//           atrasado, pior caso 83,3 s.
// MP3/WAV/OGG não resolvem (120,0 / 120,0 / 58,5 s). Pedindo MM:SS:
//   Embo   — último terço 1,52 s, pior caso 2,5 s, fim em 79,0 s.
//   OpenAI — último terço 0,21 s, pior caso 2,9 s, fim em 161,0 s.
// E o reel da OpenAI (2min46s de entrevistas em inglês) saiu SEM legenda: a
// falha da transcrição virava null e o reel era publicado mesmo assim.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const generateContent = vi.fn();
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn(function () {
    return { getGenerativeModel: () => ({ generateContent }) };
  }),
}));

import {
  parseTimestamp,
  classificaRespostaLegenda,
  transcreverFalaDoClipe,
  TWEET_REEL_SUBTITLE_PROMPT,
} from "../tweet-reel-transcript.js";
import {
  prepareTweetReelSubtitles,
  deveSegurarSemLegenda,
  SUBTITLE_RETRY_DELAY_MS,
} from "../../media/tweet-reel-subtitles.js";

const ORIGINAL_KEY = process.env.GEMINI_API_KEY;
beforeEach(() => {
  process.env.GEMINI_API_KEY = "chave-de-teste";
  generateContent.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = ORIGINAL_KEY;
  vi.restoreAllMocks();
});

const resposta = (obj: unknown) => ({ response: { text: () => JSON.stringify(obj) } });

describe("M-240 — o prompt pede MM:SS, nunca segundos decimais", () => {
  it("pede o formato MM:SS e não pede segundos decimais", () => {
    // Regressão que este teste barra: voltar para segundos decimais trouxe a
    // legenda 30–61 s atrasada no fim do vídeo (medição acima).
    expect(TWEET_REEL_SUBTITLE_PROMPT).toContain("MM:SS");
    expect(TWEET_REEL_SUBTITLE_PROMPT).not.toMatch(/SEGUNDOS \(decimais\)/i);
  });
});

describe("M-240 — parseTimestamp", () => {
  it("MM:SS, M:SS, MM:SS.s e H:MM:SS viram segundos", () => {
    expect(parseTimestamp("01:07")).toBe(67);
    expect(parseTimestamp("1:07")).toBe(67);
    expect(parseTimestamp("00:05.5")).toBe(5.5);
    expect(parseTimestamp("02:41")).toBe(161);
    expect(parseTimestamp("1:02:03")).toBe(3723);
  });
  it("número continua aceito (respostas antigas)", () => {
    expect(parseTimestamp(12.5)).toBe(12.5);
    expect(parseTimestamp(0)).toBe(0);
  });
  it("lixo, negativo e segundos/minutos fora de 0–59 → NaN", () => {
    expect(parseTimestamp("abc")).toBeNaN();
    expect(parseTimestamp("01:75")).toBeNaN();
    expect(parseTimestamp("1:60:00")).toBeNaN();
    expect(parseTimestamp(-3)).toBeNaN();
    expect(parseTimestamp(null)).toBeNaN();
  });
});

describe("M-240 — classificaRespostaLegenda distingue sem fala de falha", () => {
  it("segmentos em MM:SS viram segundos, ordenados", () => {
    const r = classificaRespostaLegenda(
      JSON.stringify({
        segments: [
          { start: "00:03", end: "00:05", text: "Nosso objetivo é levar robôs" },
          { start: "00:00", end: "00:03", text: "Na Embo, estamos construindo o cérebro" },
        ],
      })
    );
    expect(r).toEqual({
      kind: "legendas",
      segments: [
        { start: 0, end: 3, text: "Na Embo, estamos construindo o cérebro" },
        { start: 3, end: 5, text: "Nosso objetivo é levar robôs" },
      ],
    });
  });

  it("lista vazia → sem-fala (música, demo muda): segue sem legenda", () => {
    expect(classificaRespostaLegenda('{"segments":[]}')).toEqual({ kind: "sem-fala" });
  });

  it("JSON inválido ou fora do contrato → falhou (não sabemos se havia fala)", () => {
    expect(classificaRespostaLegenda("não sei").kind).toBe("falhou");
    expect(classificaRespostaLegenda('{"legendas":[]}').kind).toBe("falhou");
  });

  it("empate no mesmo segundo ganha 1 s (resolução do MM:SS), sem invadir o próximo", () => {
    const r = classificaRespostaLegenda(
      JSON.stringify({
        segments: [
          { start: "00:04", end: "00:04", text: "Oi" },
          { start: "00:04.5", end: "00:06", text: "tudo bem?" },
        ],
      })
    );
    expect(r.kind).toBe("legendas");
    if (r.kind === "legendas") expect(r.segments[0]).toEqual({ start: 4, end: 4.5, text: "Oi" });
  });

  it("trecho invertido sai ANTES de mexer nos vizinhos (não encurta a legenda ao lado)", () => {
    // Mutação que sobreviveu na 1ª rodada: sem o filtro antecipado, o trecho
    // invertido ainda contava como "próximo" e cortava o empate vizinho para
    // meio segundo antes de ser descartado no fim.
    const r = classificaRespostaLegenda(
      JSON.stringify({
        segments: [
          { start: "00:04", end: "00:04", text: "Oi" },
          { start: "00:04.5", end: "00:02", text: "lixo invertido" },
        ],
      })
    );
    expect(r).toEqual({ kind: "legendas", segments: [{ start: 4, end: 5, text: "Oi" }] });
  });

  it("tempo invertido é descartado; se só sobrar lixo → sem-fala", () => {
    expect(
      classificaRespostaLegenda(JSON.stringify({ segments: [{ start: "00:09", end: "00:03", text: "x" }] }))
    ).toEqual({ kind: "sem-fala" });
  });
});

describe("M-240 — transcreverFalaDoClipe nunca lança e diz o porquê", () => {
  const AUDIO = Buffer.from("fLaC-fake");
  it("erro da API → falhou com o motivo", async () => {
    // (Não usar "429" aqui: o withModelFallback espera de verdade na cota —
    // é o comportamento certo em produção, mas trava o teste.)
    generateContent.mockRejectedValue(new Error("500 interno"));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    if (r.kind === "falhou") expect(r.motivo).toContain("500 interno");
  });
  it("sem chave → falhou (não 'sem fala': não sabemos)", async () => {
    delete process.env.GEMINI_API_KEY;
    expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
  });
  it("resposta sem fala → sem-fala", async () => {
    generateContent.mockResolvedValue(resposta({ segments: [] }));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual({ kind: "sem-fala" });
  });
});

describe("M-240 — prepareTweetReelSubtitles tenta 2 vezes antes de concluir falha", () => {
  const base = {
    videoPath: "/tmp/x.mp4",
    maxSeconds: 300,
    jobId: "t",
    extrair: async () => Buffer.from("audio"),
    // Fase 14 (2b, revisão) — com o detector de fala ligado por padrão, estes
    // testes passaram a usar a sonda e o detector de verdade: o "clipe sem áudio
    // extraível" rodava o ffprobe da máquina em /tmp/x.mp4. Aqui os dois dizem
    // "não sei", que é quando vale a regra do M-240 — nenhum processo roda e o
    // resultado não depende do que existe no disco.
    sondar: async () => ({
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0 as const,
      audio: "erro" as const,
    }),
    detectar: async () => null,
  };

  it("1ª falha + 2ª OK → legendas, com a pausa entre elas", async () => {
    const transcrever = vi
      .fn()
      .mockResolvedValueOnce({ kind: "falhou", motivo: "429" })
      .mockResolvedValueOnce({ kind: "legendas", segments: [{ start: 0, end: 2, text: "Olá" }] });
    const dormir = vi.fn(async () => {});
    const r = await prepareTweetReelSubtitles({ ...base, transcrever, dormir });
    expect(r.kind).toBe("legendas");
    expect(transcrever).toHaveBeenCalledTimes(2);
    expect(dormir).toHaveBeenCalledWith(SUBTITLE_RETRY_DELAY_MS);
  });

  it("2 falhas → falhou (a montagem segura o reel)", async () => {
    const transcrever = vi.fn().mockResolvedValue({ kind: "falhou", motivo: "429" });
    const r = await prepareTweetReelSubtitles({ ...base, transcrever, dormir: async () => {} });
    expect(r.kind).toBe("falhou");
    expect(transcrever).toHaveBeenCalledTimes(2);
  });

  it("sem fala não tenta de novo nem segura", async () => {
    const transcrever = vi.fn().mockResolvedValue({ kind: "sem-fala" });
    const r = await prepareTweetReelSubtitles({ ...base, transcrever, dormir: async () => {} });
    expect(r).toEqual({ kind: "sem-fala" });
    expect(transcrever).toHaveBeenCalledTimes(1);
  });

  it("clipe sem áudio extraível → sem-fala", async () => {
    const transcrever = vi.fn();
    const sondar = vi.fn(base.sondar);
    const r = await prepareTweetReelSubtitles({
      ...base,
      extrair: async () => null,
      transcrever,
      sondar,
    });
    expect(r).toEqual({ kind: "sem-fala" });
    expect(transcrever).not.toHaveBeenCalled();
    // quem respondeu foi a sonda injetada, não o ffprobe da máquina
    expect(sondar).toHaveBeenCalledWith("/tmp/x.mp4");
  });

  it("extração que lança → falhou (nunca propaga)", async () => {
    const r = await prepareTweetReelSubtitles({
      ...base,
      extrair: async () => {
        throw new Error("ffmpeg morreu");
      },
    });
    expect(r.kind).toBe("falhou");
  });
});

describe("M-240 — quando a montagem segura o reel", () => {
  it("falhou + obrigatória → segura (não publica em inglês)", () => {
    expect(deveSegurarSemLegenda({ kind: "falhou", motivo: "429" }, true)).toBe(true);
  });
  it("sem fala → publica sem legenda", () => {
    expect(deveSegurarSemLegenda({ kind: "sem-fala" }, true)).toBe(false);
  });
  it("legendas prontas → publica", () => {
    expect(deveSegurarSemLegenda({ kind: "legendas", cues: [] }, true)).toBe(false);
  });
  it("TWEET_REEL_SUBTITLES_REQUIRED=off → comportamento antigo (publica)", () => {
    expect(deveSegurarSemLegenda({ kind: "falhou", motivo: "429" }, false)).toBe(false);
  });
});
