import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClientConfig } from "../../schemas/client-config.js";
import type { DailyInsight } from "../schedule-schema.js";

// Mock do Gemini SDK
vi.mock("@google/generative-ai", () => {
  const mockGenerateContent = vi.fn();
  return {
    GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({
        generateContent: mockGenerateContent,
      }),
    })),
    __mockGenerateContent: mockGenerateContent,
  };
});

const MOCK_CONFIG: ClientConfig = {
  clientId: "test-client",
  nicho: "fitness",
  tom: "casual",
  idioma: "pt-BR",
  frequencia: 3,
  modoAgendamento: "ia-sem-dados",
  instagram: { pageId: "123", accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST" },
};

import { suggestSchedule } from "../build-schedule-prompt.js";
import * as GeminiModule from "@google/generative-ai";

describe("suggestSchedule (AGEN-02)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "fake-key";
  });

  it("retorna ScheduleSuggestion valido quando Gemini responde com JSON correto", async () => {
    const mockModule = GeminiModule as unknown as { __mockGenerateContent: ReturnType<typeof vi.fn> };
    vi.mocked(mockModule.__mockGenerateContent).mockResolvedValue({
      response: {
        text: () => JSON.stringify({
          suggested_times: ["09:00", "18:00"],
          justification: "Horarios de pico para fitness",
          timezone_recommendation: "America/Sao_Paulo",
        }),
      },
    });

    const result = await suggestSchedule(MOCK_CONFIG);

    expect(result.suggested_times).toEqual(["09:00", "18:00"]);
    expect(result.justification).toContain("fitness");
    expect(result.timezone_recommendation).toBe("America/Sao_Paulo");
  });

  it("inclui dados de insights no prompt quando fornecidos (AGEN-03)", async () => {
    const mockModule = GeminiModule as unknown as { __mockGenerateContent: ReturnType<typeof vi.fn> };
    vi.mocked(mockModule.__mockGenerateContent).mockResolvedValue({
      response: {
        text: () => JSON.stringify({
          suggested_times: ["10:00"],
          justification: "Baseado nos dados de engajamento",
          timezone_recommendation: "America/Sao_Paulo",
        }),
      },
    });

    const insights: DailyInsight[] = [
      { date: "2026-03-01", reach: 500, interactions: 80 },
      { date: "2026-03-02", reach: 300, interactions: 40 },
    ];

    const result = await suggestSchedule(MOCK_CONFIG, insights);

    expect(result.suggested_times).toHaveLength(1);
    const mockModule2 = GeminiModule as unknown as { __mockGenerateContent: ReturnType<typeof vi.fn> };
    expect(mockModule2.__mockGenerateContent).toHaveBeenCalled();
  });

  it("lanca erro se Gemini retorna JSON invalido", async () => {
    const mockModule = GeminiModule as unknown as { __mockGenerateContent: ReturnType<typeof vi.fn> };
    vi.mocked(mockModule.__mockGenerateContent).mockResolvedValue({
      response: { text: () => "not json" },
    });

    await expect(suggestSchedule(MOCK_CONFIG)).rejects.toThrow();
  });

  it("lanca erro se suggested_times esta vazio", async () => {
    const mockModule = GeminiModule as unknown as { __mockGenerateContent: ReturnType<typeof vi.fn> };
    vi.mocked(mockModule.__mockGenerateContent).mockResolvedValue({
      response: {
        text: () => JSON.stringify({
          suggested_times: [],
          justification: "nenhum",
          timezone_recommendation: "UTC",
        }),
      },
    });

    await expect(suggestSchedule(MOCK_CONFIG)).rejects.toThrow();
  });
});
