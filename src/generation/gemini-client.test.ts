import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClientConfig } from "../schemas/client-config.js";

const VALID_IMAGE_JSON = JSON.stringify({
  format: "image",
  script: "Test script content.",
  caption: "Test caption with CTA",
  hashtags: ["#test1", "#test2", "#test3", "#test4", "#test5"],
});

// Mock GoogleGenerativeAI antes do import. Por padrão retorna JSON válido
// (usado tanto no rascunho quanto no passe de refino).
const mockGenerateContent = vi.fn().mockResolvedValue({
  response: { text: () => VALID_IMAGE_JSON },
});

const mockGetGenerativeModel = vi.fn().mockReturnValue({
  generateContent: mockGenerateContent,
});

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: mockGetGenerativeModel,
  })),
}));

const fakeConfig: ClientConfig = {
  clientId: "test-client",
  nicho: "fitness",
  tom: "inspirador",
  idioma: "en-US",
  frequencia: 3,
  modoAgendamento: "manual",
  instagram: {
    pageId: "123",
    accessTokenEnvVar: "TEST_TOKEN",
  },
};

describe("gemini-client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateContent.mockResolvedValue({
      response: { text: () => VALID_IMAGE_JSON },
    });
    process.env.GEMINI_API_KEY = "test-key-for-smoke";
  });

  it('passes model "gemini-2.5-flash" to getGenerativeModel', async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    expect(mockGetGenerativeModel).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.5-flash",
      })
    );
  });

  it("passes a temperature in the generationConfig", async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    expect(mockGetGenerativeModel).toHaveBeenCalledWith(
      expect.objectContaining({
        generationConfig: expect.objectContaining({
          temperature: expect.any(Number),
        }),
      })
    );
  });

  it("runs the M-42 score→critique→rewrite loop (scores and refines)", async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    // M-42: além do rascunho, o motor PONTUA (editor-chefe) e REESCREVE.
    const prompts = mockGenerateContent.mock.calls.map((c) => String(c[0]));
    expect(prompts.some((p) => p.includes("EDITOR-CHEFE"))).toBe(true); // pontuação
    expect(prompts.some((p) => p.includes("improve"))).toBe(true); // reescrita
    expect(mockGenerateContent.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("falls back to the draft when the refine pass returns invalid JSON", async () => {
    mockGenerateContent
      .mockResolvedValueOnce({ response: { text: () => VALID_IMAGE_JSON } })
      .mockResolvedValueOnce({ response: { text: () => "not valid json {" } });

    const { generateContent } = await import("./gemini-client.js");
    const result = await generateContent(fakeConfig);

    // Mesmo com o refino falhando, retorna o rascunho válido sem lançar erro.
    // M-65 #5: generateContent agora devolve { content, quality }.
    expect(result.content.format).toBe("image");
    expect(result.content.caption).toBe("Test caption with CTA");
  });

  // M-218 — tema genérico banido é checado no RASCUNHO, antes do otimizador.
  describe("M-218 — tema genérico no rascunho", () => {
    const BANNED_IMAGE_JSON = JSON.stringify({
      format: "image",
      script: "Cansado de pagar por cada ferramenta de IA todo mês?",
      caption: "Cansado de pagar por cada ferramenta de IA todo mês?",
      hashtags: ["#test1", "#test2", "#test3", "#test4", "#test5"],
    });

    const systemInstructions = () =>
      mockGetGenerativeModel.mock.calls.map((c) =>
        String((c[0] as { systemInstruction?: string }).systemInstruction ?? "")
      );

    it("rascunho banido gera exatamente um novo draft antes de qualquer nota", async () => {
      mockGenerateContent
        .mockResolvedValueOnce({ response: { text: () => BANNED_IMAGE_JSON } })
        .mockResolvedValue({ response: { text: () => VALID_IMAGE_JSON } });

      const { generateContent } = await import("./gemini-client.js");
      const result = await generateContent(fakeConfig);

      const prompts = mockGenerateContent.mock.calls.map((c) => String(c[0]));
      const firstScore = prompts.findIndex((p) => p.includes("EDITOR-CHEFE"));
      const instr = systemInstructions();
      // Só a 2ª chamada (novo rascunho) carrega a diretiva, e ela vem ANTES
      // da 1ª nota do otimizador.
      const retryIdx = instr.map((s, i) => (s.includes("<banned_attempt>") ? i : -1)).filter((i) => i >= 0);
      expect(retryIdx).toEqual([1]);
      expect(firstScore).toBeGreaterThan(1);
      expect(result.genericThemeRetried).toBe(true);
      expect(result.content.caption).toBe("Test caption with CTA");
    });

    it("rascunho limpo não refaz o draft", async () => {
      const { generateContent } = await import("./gemini-client.js");
      const result = await generateContent(fakeConfig);
      expect(result.genericThemeRetried).toBe(false);
      expect(systemInstructions().some((s) => s.includes("<banned_attempt>"))).toBe(false);
    });

    it("recentCaptions chega na regeneração (bloco <anti_formula> nos dois rascunhos)", async () => {
      mockGenerateContent
        .mockResolvedValueOnce({ response: { text: () => BANNED_IMAGE_JSON } })
        .mockResolvedValue({ response: { text: () => VALID_IMAGE_JSON } });

      const { generateContent } = await import("./gemini-client.js");
      await generateContent(
        fakeConfig,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ["Você sabia que dá pra automatizar isso? O que você acha?"]
      );

      const instr = systemInstructions();
      expect(instr[0]).toContain("<anti_formula>");
      expect(instr[1]).toContain("<banned_attempt>");
      expect(instr[1]).toContain("<anti_formula>");
    });

    it("mantém o 2º rascunho e não lança quando o tema persiste", async () => {
      mockGenerateContent
        .mockResolvedValueOnce({ response: { text: () => BANNED_IMAGE_JSON } })
        .mockResolvedValueOnce({ response: { text: () => BANNED_IMAGE_JSON } })
        .mockResolvedValue({ response: { text: () => "not valid json {" } });

      const { generateContent } = await import("./gemini-client.js");
      const result = await generateContent(fakeConfig);
      expect(result.genericThemeRetried).toBe(true);
      expect(
        systemInstructions().filter((s) => s.includes("<banned_attempt>"))
      ).toHaveLength(1);
    });

    it("GENERIC_THEME_DRAFT_RETRY=off desliga o novo rascunho", async () => {
      process.env.GENERIC_THEME_DRAFT_RETRY = "off";
      try {
        mockGenerateContent
          .mockResolvedValueOnce({ response: { text: () => BANNED_IMAGE_JSON } })
          .mockResolvedValue({ response: { text: () => VALID_IMAGE_JSON } });
        const { generateContent } = await import("./gemini-client.js");
        const result = await generateContent(fakeConfig);
        expect(result.genericThemeRetried).toBe(false);
        expect(systemInstructions().some((s) => s.includes("<banned_attempt>"))).toBe(false);
      } finally {
        delete process.env.GENERIC_THEME_DRAFT_RETRY;
      }
    });
  });

  // M-219 — o refino usa withModelFallback (antes só withQuotaBackoff): sob 429
  // persistente no primário, a reescrita cai pro modelo de fallback.
  it("M-219 — 429 no primário durante o refino cai no modelo de fallback", async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refineModels: string[] = [];
    mockGetGenerativeModel.mockImplementation((cfg: { model: string }) => ({
      generateContent: (prompt: unknown) => {
        if (String(prompt).includes("draft post to improve")) {
          if (cfg.model === "gemini-2.5-flash") {
            return Promise.reject(
              new Error("429 Too Many Requests: RESOURCE_EXHAUSTED")
            );
          }
          refineModels.push(cfg.model);
        }
        return mockGenerateContent(prompt);
      },
    }));
    try {
      const { generateContent } = await import("./gemini-client.js");
      let settled = false;
      const p = generateContent(fakeConfig).finally(() => {
        settled = true;
      });
      // Os backoffs de quota (45s) rodam em ms virtuais.
      for (let i = 0; i < 50 && !settled; i++) {
        await vi.advanceTimersByTimeAsync(45_000);
      }
      const result = await p;
      expect(result.content.format).toBe("image");
      expect(refineModels.length).toBeGreaterThan(0);
      expect(refineModels.every((m) => m === "gemini-2.5-flash-lite")).toBe(true);
    } finally {
      vi.useRealTimers();
      warnSpy.mockRestore();
      mockGetGenerativeModel.mockReset();
      mockGetGenerativeModel.mockReturnValue({
        generateContent: mockGenerateContent,
      });
    }
  });

  it("does not call any real network endpoint", async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    // Se chegou aqui sem timeout/network error, nao houve chamada real
    expect(mockGenerateContent).toHaveBeenCalled();
  });
});
