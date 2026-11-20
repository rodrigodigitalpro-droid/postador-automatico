// M-236 — gancho no primeiro segundo do tweet-reel: teto de palavras da frase
// do overlay (TWEET_REEL_HOOK_MAX_WORDS, default 8), escolha da variante mais
// curta SEM truncar, e o prompt/parse do radar-phrase usando a regra.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { generateContentMock, getModelMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  getModelMock: vi.fn(),
}));

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(cfg: unknown) {
      getModelMock(cfg);
      return { generateContent: generateContentMock };
    }
  },
}));

import {
  countHookWords,
  hookPhrasePromptRule,
  pickHookPhrase,
  tweetReelHookMaxWords,
  TWEET_REEL_HOOK_MIN_WORDS,
} from "../tweet-reel-hook.js";
import { judgeAndPhraseBatch } from "../../intelligence/radar-phrase.js";

const ORIGINAL = { ...process.env };

beforeEach(() => {
  delete process.env.TWEET_REEL_HOOK_MAX_WORDS;
  generateContentMock.mockReset();
  getModelMock.mockReset();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.restoreAllMocks();
});

describe("tweetReelHookMaxWords (flag)", () => {
  it("default 8", () => {
    expect(tweetReelHookMaxWords()).toBe(8);
  });
  it("0 desliga (prompt antigo)", () => {
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "0";
    expect(tweetReelHookMaxWords()).toBe(0);
  });
  it("valor abaixo do piso sobe para o piso (5)", () => {
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "3";
    expect(tweetReelHookMaxWords()).toBe(TWEET_REEL_HOOK_MIN_WORDS);
  });
  it("valor inválido → default 8", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "muitas";
    expect(tweetReelHookMaxWords()).toBe(8);
  });
});

describe("countHookWords", () => {
  it("conta palavras por espaço, ignorando espaços extras", () => {
    expect(countHookWords("  Isso foi   100% feito por IA ")).toBe(6);
    expect(countHookWords("")).toBe(0);
    expect(countHookWords(null)).toBe(0);
  });
});

describe("pickHookPhrase (validador)", () => {
  const longa =
    "Essa ferramenta de IA gerou um comercial inteiro em minutos sem filmar nada";
  it("principal dentro do teto → fica com ela", () => {
    const r = pickHookPhrase(["Isso foi 100% feito por IA", "Feito por IA, sério mesmo"], 8);
    expect(r).toEqual({ phrase: "Isso foi 100% feito por IA", words: 6, withinLimit: true });
  });
  it("principal estoura → usa a variante curta que cabe", () => {
    const r = pickHookPhrase([longa, "Comercial inteiro feito só com IA"], 8);
    expect(r.phrase).toBe("Comercial inteiro feito só com IA");
    expect(r.withinLimit).toBe(true);
  });
  it("nenhuma cabe → a mais curta, SEM truncar, com withinLimit=false", () => {
    const media = "Essa IA gerou um comercial inteiro sem filmar nada";
    const r = pickHookPhrase([longa, media], 8);
    expect(r.phrase).toBe(media); // texto intacto
    expect(r.words).toBe(9);
    expect(r.withinLimit).toBe(false);
  });
  it("variante abaixo do piso não é escolhida (isUsablePhrase exige 5)", () => {
    const r = pickHookPhrase(["Isso foi 100% feito por IA", "Feito por IA"], 8);
    expect(r.phrase).toBe("Isso foi 100% feito por IA");
  });
  it("flag desligada (0) → 1ª preenchida, comportamento antigo", () => {
    const r = pickHookPhrase(["", longa, "curta demais aqui ok sim"], 0);
    expect(r.phrase).toBe(longa);
    expect(r.withinLimit).toBe(true);
  });
  it("nada preenchido → null", () => {
    expect(pickHookPhrase([null, undefined, "  "], 8).phrase).toBeNull();
  });
});

describe("hookPhrasePromptRule", () => {
  it("com teto: pede 5 a N palavras + variante 'alt'", () => {
    const r = hookPhrasePromptRule(8);
    expect(r).toContain("de 5 a 8");
    expect(r).toContain("'alt'");
    expect(r).not.toContain("15 a 25");
  });
  it("desligado: texto antigo de 15 a 25 palavras", () => {
    expect(hookPhrasePromptRule(0)).toContain("15 a 25");
  });
});

describe("judgeAndPhraseBatch usa o gancho (M-236)", () => {
  const cand = [{ sourcePlatform: "x", title: "Sora is now free", author: "@openai" }];
  const respond = (items: unknown) =>
    generateContentMock.mockResolvedValue({
      response: { text: () => JSON.stringify({ items }) },
    });

  it("prompt pede o gancho curto e escolhe a variante 'alt' quando a frase estoura", async () => {
    process.env.GEMINI_API_KEY = "fake";
    respond([
      {
        i: 1,
        relevant: true,
        phrase: "A OpenAI acabou de liberar o Sora de graça para absolutamente todo mundo",
        alt: "O Sora agora é de graça",
        note: "",
      },
    ]);
    const out = await judgeAndPhraseBatch(cand);
    const cfg = getModelMock.mock.calls[0][0] as { systemInstruction: string };
    expect(cfg.systemInstruction).toContain("de 5 a 8");
    expect(cfg.systemInstruction).toContain('"alt"');
    expect(out[0].phrase).toBe("O Sora agora é de graça");
  });

  it("nenhuma variante cabe → mantém a mais curta inteira e avisa", async () => {
    process.env.GEMINI_API_KEY = "fake";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const frase = "A OpenAI acabou de liberar o Sora de graça para todo mundo";
    respond([{ i: 1, relevant: true, phrase: frase, note: "" }]);
    const out = await judgeAndPhraseBatch(cand);
    expect(out[0].phrase).toBe(frase);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("M-236"))).toBe(true);
  });

  it("flag 0 → prompt antigo (15 a 25) e sem campo 'alt'", async () => {
    process.env.GEMINI_API_KEY = "fake";
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "0";
    const frase = "A OpenAI acabou de liberar o Sora de graça para todo mundo";
    respond([{ i: 1, relevant: true, phrase: frase, note: "" }]);
    const out = await judgeAndPhraseBatch(cand);
    const cfg = getModelMock.mock.calls[0][0] as { systemInstruction: string };
    expect(cfg.systemInstruction).toContain("15 a 25");
    expect(cfg.systemInstruction).not.toContain('"alt"');
    expect(out[0].phrase).toBe(frase);
  });
});
