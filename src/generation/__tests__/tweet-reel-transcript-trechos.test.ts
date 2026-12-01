// src/generation/__tests__/tweet-reel-transcript-trechos.test.ts
//
// Fase 14 (2b) — a NOVA TENTATIVA da legenda leva no prompt os trechos em que
// o detector de fala local mediu voz. Sem trechos, a requisição ao Gemini é a
// de sempre (M-240): a 1ª chamada de todo reel não muda.
//
// SDK do Gemini mockado (padrão do tweet-reel-legenda-m240.test): nenhuma
// chamada real.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const generateContent = vi.fn();
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn(function () {
    return { getGenerativeModel: () => ({ generateContent }) };
  }),
}));

import {
  buildSubtitlePrompt,
  formatMmSs,
  transcreverFalaDoClipe,
  TWEET_REEL_SUBTITLE_PROMPT,
} from "../tweet-reel-transcript.js";

const ORIGINAL_KEY = process.env.GEMINI_API_KEY;
beforeEach(() => {
  process.env.GEMINI_API_KEY = "chave-de-teste";
  generateContent.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = ORIGINAL_KEY;
  vi.restoreAllMocks();
});

const resposta = (obj: unknown) => ({ response: { text: () => JSON.stringify(obj) } });
const AUDIO = Buffer.from("fLaC-fake");

/** As partes ({text} e {inlineData}) da n-ésima requisição feita ao SDK. */
const partes = (n = 0) =>
  generateContent.mock.calls[n][0] as [
    { text: string },
    { inlineData: { mimeType: string; data: string } },
  ];

describe("fase 14 (2b) — formatMmSs", () => {
  it.each<[number, string]>([
    [0, "00:00"],
    [7, "00:07"],
    [59.9, "00:59"],
    [60, "01:00"],
    [67, "01:07"],
    [161, "02:41"],
    [600, "10:00"],
    [3723, "62:03"],
  ])("%s s → %s", (segundos, esperado) => {
    expect(formatMmSs(segundos)).toBe(esperado);
  });

  it("negativo, NaN e infinito viram 00:00 (nunca texto quebrado no prompt)", () => {
    expect(formatMmSs(-5)).toBe("00:00");
    expect(formatMmSs(NaN)).toBe("00:00");
    expect(formatMmSs(Infinity)).toBe("00:00");
  });
});

describe("fase 14 (2b) — buildSubtitlePrompt", () => {
  it("sem trechos é EXATAMENTE o prompt do M-240", () => {
    expect(buildSubtitlePrompt()).toBe(TWEET_REEL_SUBTITLE_PROMPT);
    expect(buildSubtitlePrompt(undefined)).toBe(TWEET_REEL_SUBTITLE_PROMPT);
    expect(buildSubtitlePrompt([])).toBe(TWEET_REEL_SUBTITLE_PROMPT);
  });

  it("trechos inválidos são ignorados; só inválidos = prompt do M-240", () => {
    expect(
      buildSubtitlePrompt([
        { start: 5, end: 5 },
        { start: 9, end: 2 },
        { start: NaN, end: 4 },
      ])
    ).toBe(TWEET_REEL_SUBTITLE_PROMPT);
  });

  it("com trechos: o prompt de sempre + o aviso do detector, com os trechos em MM:SS", () => {
    const prompt = buildSubtitlePrompt([
      { start: 0, end: 14 },
      { start: 67, end: 161 },
    ]);
    expect(prompt.startsWith(TWEET_REEL_SUBTITLE_PROMPT)).toBe(true);
    expect(prompt).toContain("detector de voz local");
    expect(prompt).toContain("00:00–00:14, 01:07–02:41");
    // continua pedindo MM:SS e o mesmo contrato de resposta (M-240)
    expect(prompt).toContain('{"segments":[]}');
    expect(prompt).not.toMatch(/segundos decimais/i);
  });

  it("um trecho inválido no meio não derruba os válidos", () => {
    const prompt = buildSubtitlePrompt([
      { start: 3, end: 3 },
      { start: 10, end: 20 },
    ]);
    expect(prompt).toContain("trechos (MM:SS) 00:10–00:20.");
  });
});

describe("fase 14 (2b) — transcreverFalaDoClipe com os trechos do detector", () => {
  it("sem opções: a requisição é a do M-240 (prompt fixo + o áudio)", async () => {
    generateContent.mockResolvedValue(resposta({ segments: [] }));
    expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual({ kind: "sem-fala" });
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(partes()).toEqual([
      { text: TWEET_REEL_SUBTITLE_PROMPT },
      { inlineData: { mimeType: "audio/flac", data: AUDIO.toString("base64") } },
    ]);
  });

  it("opções vazias ou trechos vazios: também a requisição do M-240", async () => {
    generateContent.mockResolvedValue(resposta({ segments: [] }));
    await transcreverFalaDoClipe(AUDIO, "audio/flac", {});
    await transcreverFalaDoClipe(AUDIO, "audio/flac", { trechosDeFala: [] });
    expect(partes(0)[0].text).toBe(TWEET_REEL_SUBTITLE_PROMPT);
    expect(partes(1)[0].text).toBe(TWEET_REEL_SUBTITLE_PROMPT);
  });

  it("com trechos: o prompt leva o aviso e o áudio é o mesmo", async () => {
    generateContent.mockResolvedValue(
      resposta({ segments: [{ start: "00:03", end: "00:05", text: "Isso muda tudo" }] })
    );
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac", {
      trechosDeFala: [{ start: 0, end: 80 }],
    });
    expect(r).toEqual({
      kind: "legendas",
      segments: [{ start: 3, end: 5, text: "Isso muda tudo" }],
    });
    const [texto, midia] = partes();
    expect(texto.text).toBe(buildSubtitlePrompt([{ start: 0, end: 80 }]));
    expect(texto.text).toContain("00:00–01:20");
    expect(midia).toEqual({
      inlineData: { mimeType: "audio/flac", data: AUDIO.toString("base64") },
    });
  });

  it("com trechos, 'sem fala' continua sendo 'sem fala' (quem decide o que fazer é a matriz)", async () => {
    generateContent.mockResolvedValue(resposta({ segments: [] }));
    expect(
      await transcreverFalaDoClipe(AUDIO, "audio/flac", { trechosDeFala: [{ start: 0, end: 80 }] })
    ).toEqual({ kind: "sem-fala" });
  });
});
