import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// M-219 — timeouts e fallback de modelo no caminho de engajamento.
//   1. fetchComments/postCommentReply passam AbortSignal (fetch pendurado na
//      Graph não segura o run até o kill de maxDuration);
//   2. generateCommentReply sob 429 persistente no primário cai pro modelo de
//      fallback (pool grátis separado) em vez de virar "unavailable".

const mockGetGenerativeModel = vi.fn();

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: mockGetGenerativeModel,
  })),
}));

const quotaErr = () => new Error("429 Too Many Requests: RESOURCE_EXHAUSTED");

const okJson = (body: unknown) =>
  ({ ok: true, status: 200, statusText: "OK", json: async () => body }) as Response;

describe("M-219 — timeout nos fetches da Graph", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetchComments passa um AbortSignal ao fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okJson({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchComments } = await import("./comment-replier.js");
    await fetchComments("media1", "tok");
    const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("postCommentReply passa um AbortSignal ao fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okJson({ id: "r1" }));
    vi.stubGlobal("fetch", fetchMock);
    const { postCommentReply } = await import("./comment-replier.js");
    expect(await postCommentReply("c1", "obrigado!", "tok")).toBe("r1");
    const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("M-219 — generateCommentReply com withModelFallback", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetGenerativeModel.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
  });
  afterEach(() => {
    vi.useRealTimers();
    warnSpy.mockRestore();
  });

  it("429 persistente no primário cai no modelo de fallback e responde", async () => {
    mockGetGenerativeModel.mockImplementation((cfg: { model: string }) => ({
      generateContent: async () => {
        if (cfg.model === "gemini-2.5-flash") throw quotaErr();
        return { response: { text: () => "Que bom que curtiu! Testa e me conta." } };
      },
    }));
    const { generateCommentReply } = await import("./comment-replier.js");
    const p = generateCommentReply({
      comment: { id: "c1", text: "Adorei a dica!", username: "fa", timestamp: null },
      postCaption: "legenda",
      niche: "tecnologia",
    });
    await vi.advanceTimersByTimeAsync(45_000);
    const result = await p;

    expect(result).toEqual({
      kind: "reply",
      text: "Que bom que curtiu! Testa e me conta.",
    });
    const models = mockGetGenerativeModel.mock.calls.map(
      (c) => (c[0] as { model: string }).model
    );
    expect(models).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
    ]);
  });

  it("erro não-quota continua virando 'unavailable' sem trocar de modelo", async () => {
    mockGetGenerativeModel.mockImplementation(() => ({
      generateContent: async () => {
        throw new Error("500 Internal");
      },
    }));
    const { generateCommentReply } = await import("./comment-replier.js");
    const result = await generateCommentReply({
      comment: { id: "c1", text: "Adorei!", username: "fa", timestamp: null },
      postCaption: null,
      niche: "tecnologia",
    });
    expect(result).toEqual({ kind: "unavailable" });
    expect(mockGetGenerativeModel).toHaveBeenCalledTimes(1);
  });
});
