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

  it("does not call any real network endpoint", async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    // Se chegou aqui sem timeout/network error, nao houve chamada real
    expect(mockGenerateContent).toHaveBeenCalled();
  });
});
