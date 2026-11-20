// src/generation/__tests__/tweet-reel-transcript.test.ts
//
// M-235 — a transcrição traduzida é best-effort: qualquer falha → null (reel
// sem legenda, igual a antes). Gemini mockado — nenhuma chamada real.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const generateContent = vi.fn();
const getGenerativeModel = vi.fn(() => ({ generateContent }));
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn(function () {
    return { getGenerativeModel };
  }),
}));

import { transcribeTweetReelSubtitles } from "../tweet-reel-transcript.js";

const ORIGINAL_KEY = process.env.GEMINI_API_KEY;
const AUDIO = Buffer.from("fLaC-fake");

beforeEach(() => {
  process.env.GEMINI_API_KEY = "chave-de-teste";
  generateContent.mockReset();
  getGenerativeModel.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = ORIGINAL_KEY;
  vi.restoreAllMocks();
});

describe("M-235 — transcribeTweetReelSubtitles", () => {
  it("resposta válida → segmentos traduzidos, 1 chamada, áudio inline", async () => {
    generateContent.mockResolvedValue({
      response: {
        text: () => '{"segments":[{"start":0,"end":2,"text":"Isso é incrível"}]}',
      },
    });
    const segs = await transcribeTweetReelSubtitles(AUDIO, "audio/flac");
    expect(segs).toEqual([{ start: 0, end: 2, text: "Isso é incrível" }]);
    expect(generateContent).toHaveBeenCalledTimes(1);
    const parts = generateContent.mock.calls[0][0];
    expect(parts[1].inlineData.mimeType).toBe("audio/flac");
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("gemini-quota"));
  });

  it("sem chave → null sem chamar o Gemini", async () => {
    delete process.env.GEMINI_API_KEY;
    expect(await transcribeTweetReelSubtitles(AUDIO, "audio/flac")).toBeNull();
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("erro da API → null (nunca lança)", async () => {
    generateContent.mockRejectedValue(new Error("500 interno"));
    expect(await transcribeTweetReelSubtitles(AUDIO, "audio/flac")).toBeNull();
  });

  it("JSON fora do contrato → null", async () => {
    generateContent.mockResolvedValue({ response: { text: () => "não sei" } });
    expect(await transcribeTweetReelSubtitles(AUDIO, "audio/flac")).toBeNull();
  });

  it("áudio vazio → null sem chamar o Gemini", async () => {
    expect(await transcribeTweetReelSubtitles(Buffer.alloc(0), "audio/flac")).toBeNull();
    expect(generateContent).not.toHaveBeenCalled();
  });
});
