import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClientConfig } from "../schemas/client-config.js";

// Mock GoogleGenerativeAI antes do import
const mockGenerateContent = vi.fn().mockResolvedValue({
  response: {
    text: () => JSON.stringify({
      format: "image",
      script: "Test script content.",
      caption: "Test caption with CTA",
      hashtags: ["#test1", "#test2", "#test3", "#test4", "#test5"],
    }),
  },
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
    process.env.GEMINI_API_KEY = "test-key-for-smoke";
  });

  it('passes model "gemini-2.0-flash-lite" to getGenerativeModel', async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    expect(mockGetGenerativeModel).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.0-flash-lite",
      })
    );
  });

  it("does not call any real network endpoint", async () => {
    const { generateContent } = await import("./gemini-client.js");
    await generateContent(fakeConfig);

    // Se chegou aqui sem timeout/network error, nao houve chamada real
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });
});
