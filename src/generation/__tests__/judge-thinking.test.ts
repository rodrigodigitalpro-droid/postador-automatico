// src/generation/__tests__/judge-thinking.test.ts
//
// M-223 — thinkingBudget 0 nos juízes/respostas atrás da flag
// GEMINI_JUDGE_THINKING. Com "0" o generationConfig enviado ao SDK leva
// `thinkingConfig: { thinkingBudget: 0 }`; sem flag (ou "default") NÃO leva —
// comportamento atual preservado. Determinístico e SEM rede (SDK mockado).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { GeneratedContent } from "../gemini-client.js";

const mockGetGenerativeModel = vi.fn();

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: mockGetGenerativeModel,
  })),
}));

import { judgeGenerationConfig } from "../model-fallback.js";
import { scoreContentQuality } from "../quality-gate.js";
import { rewriteCaptionFromEditorNotes } from "../caption-rewrite.js";
import { generateCommentReply } from "../../engagement/comment-replier.js";

type Cfg = { model: string; generationConfig?: Record<string, unknown> };
const lastGenerationConfig = () =>
  (mockGetGenerativeModel.mock.calls.at(-1)?.[0] as Cfg | undefined)
    ?.generationConfig;

const respondWith = (text: string) =>
  mockGetGenerativeModel.mockImplementation(() => ({
    generateContent: async () => ({ response: { text: () => text } }),
  }));

const CONTENT = {
  format: "image",
  script: "Três ferramentas gratuitas de IA para quem produz conteúdo.",
  caption:
    "Três ferramentas gratuitas de IA que resolvem o dia a dia. Me conta qual você vai testar.",
  hashtags: ["#ia"],
} as GeneratedContent;

const ORIGINAL_ENV = process.env.GEMINI_JUDGE_THINKING;

describe("judgeGenerationConfig (M-223)", () => {
  afterEach(() => {
    if (ORIGINAL_ENV === undefined) delete process.env.GEMINI_JUDGE_THINKING;
    else process.env.GEMINI_JUDGE_THINKING = ORIGINAL_ENV;
  });

  it('flag "0" → thinkingBudget 0', () => {
    process.env.GEMINI_JUDGE_THINKING = "0";
    expect(judgeGenerationConfig()).toEqual({
      thinkingConfig: { thinkingBudget: 0 },
    });
  });

  it('sem flag, vazia ou "default" → {} (comportamento atual)', () => {
    delete process.env.GEMINI_JUDGE_THINKING;
    expect(judgeGenerationConfig()).toEqual({});
    process.env.GEMINI_JUDGE_THINKING = "";
    expect(judgeGenerationConfig()).toEqual({});
    process.env.GEMINI_JUDGE_THINKING = "default";
    expect(judgeGenerationConfig()).toEqual({});
  });
});

describe("M-223 — chamadores repassam o config ao SDK", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetGenerativeModel.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
  });
  afterEach(() => {
    warnSpy.mockRestore();
    if (ORIGINAL_ENV === undefined) delete process.env.GEMINI_JUDGE_THINKING;
    else process.env.GEMINI_JUDGE_THINKING = ORIGINAL_ENV;
  });

  const callers: Array<[string, () => Promise<unknown>, string]> = [
    [
      "quality-gate",
      () => scoreContentQuality(CONTENT, "tecnologia"),
      JSON.stringify({ score: 8, critique: "ok" }),
    ],
    [
      "caption-rewrite",
      () =>
        rewriteCaptionFromEditorNotes({
          caption: CONTENT.caption,
          critique: "Deixe o gancho mais forte.",
          niche: "tecnologia",
        }),
      "Legenda reescrita com gancho mais forte e entrega clara para quem produz conteúdo.",
    ],
    [
      "comment-replier",
      () =>
        generateCommentReply({
          comment: { id: "c1", text: "Adorei!", username: "fa", timestamp: null },
          postCaption: "legenda",
          niche: "tecnologia",
        }),
      "Que bom que curtiu! Testa e me conta.",
    ],
  ];

  for (const [name, call, reply] of callers) {
    it(`${name}: flag "0" → generationConfig com thinkingBudget 0`, async () => {
      process.env.GEMINI_JUDGE_THINKING = "0";
      respondWith(reply);
      await call();
      expect(mockGetGenerativeModel).toHaveBeenCalled();
      expect(lastGenerationConfig()).toMatchObject({
        thinkingConfig: { thinkingBudget: 0 },
      });
    });

    it(`${name}: sem flag → generationConfig sem thinkingConfig`, async () => {
      delete process.env.GEMINI_JUDGE_THINKING;
      respondWith(reply);
      await call();
      expect(mockGetGenerativeModel).toHaveBeenCalled();
      expect(lastGenerationConfig()).not.toHaveProperty("thinkingConfig");
    });
  }
});
