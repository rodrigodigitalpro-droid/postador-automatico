import { describe, it, expect, vi, beforeEach } from "vitest";

// ---- vi.hoisted: declarar mocks ANTES do hoisting de vi.mock ----
const { mockLogger, mockMetadata, mockPublishImage, mockPublishCarousel, mockPublishReel } =
  vi.hoisted(() => ({
    mockLogger: {
      info: vi.fn(),
      error: vi.fn(),
    },
    mockMetadata: {
      set: vi.fn(),
      get: vi.fn().mockReturnValue(undefined),
    },
    mockPublishImage: vi.fn(),
    mockPublishCarousel: vi.fn(),
    mockPublishReel: vi.fn(),
  }));

// Mock @trigger.dev/sdk
vi.mock("@trigger.dev/sdk", async () => {
  const actual = await vi.importActual("@trigger.dev/sdk");
  const ActualAbort = (actual as { AbortTaskRunError: new (msg: string) => Error }).AbortTaskRunError;
  return {
    ...actual,
    task: vi.fn(
      (config: {
        id: string;
        retry?: unknown;
        maxDuration?: number;
        run: Function;
      }) => config
    ),
    logger: mockLogger,
    metadata: mockMetadata,
    retry: {
      onThrow: vi.fn(
        async (
          fn: (args: { attempt: number }) => Promise<void>,
          opts?: { maxAttempts?: number }
        ) => {
          const maxAttempts = opts?.maxAttempts ?? 3;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              return await fn({ attempt });
            } catch (e) {
              if (e instanceof ActualAbort) throw e;
              if (attempt === maxAttempts) throw e;
            }
          }
        }
      ),
    },
  };
});

// Mock MetaApiClient
vi.mock("../../publish/meta-client.js", () => ({
  MetaApiClient: vi.fn().mockImplementation(() => ({
    publishImage: mockPublishImage,
    publishCarousel: mockPublishCarousel,
    publishReel: mockPublishReel,
  })),
}));

// Importar AbortTaskRunError DEPOIS dos mocks
import { AbortTaskRunError } from "@trigger.dev/sdk";

// Importar a task DEPOIS dos mocks
import { publishTask } from "../../../trigger/publish-task.js";

// ---- Helpers ----

const FAKE_ACCESS_TOKEN = "secret-token-should-not-appear-in-logs";
const FAKE_ENV_VAR = "INSTAGRAM_TOKEN_TEST";
const FAKE_MEDIA_ID = "instagram-media-id-123";

const baseClientConfig = {
  clientId: "test-client",
  nicho: "saúde",
  tom: "casual" as const,
  idioma: "pt-BR" as const,
  frequencia: 3,
  modoAgendamento: "manual" as const,
  instagram: {
    pageId: "ig-page-123",
    accessTokenEnvVar: FAKE_ENV_VAR,
  },
};

// O run da task recebe (payload, { ctx }) — precisamos passar { ctx: { attempt: { number } } }
const baseRunCtx = {
  ctx: {
    attempt: { number: 1 },
  },
};

function makeImagePayload(overrides: Record<string, unknown> = {}) {
  return {
    format: "image" as const,
    mediaUrl: "https://r2.example.com/image.jpg",
    caption: "Minha legenda incrível",
    hashtags: ["saude", "bemestar"],
    clientConfig: baseClientConfig,
    ...overrides,
  };
}

function makeCarouselPayload(overrides: Record<string, unknown> = {}) {
  return {
    format: "carousel" as const,
    mediaUrls: [
      "https://r2.example.com/slide1.jpg",
      "https://r2.example.com/slide2.jpg",
    ],
    caption: "Legenda do carrossel",
    hashtags: ["carrossel", "dicas"],
    clientConfig: baseClientConfig,
    ...overrides,
  };
}

function makeReelPayload(overrides: Record<string, unknown> = {}) {
  return {
    format: "reel" as const,
    mediaUrl: "https://r2.example.com/video.mp4",
    caption: "Legenda do reel",
    hashtags: ["reel", "viral"],
    clientConfig: baseClientConfig,
    ...overrides,
  };
}

type TaskRun = { run: (payload: unknown, ctx: unknown) => Promise<unknown> };

// ---- Testes ----

describe("publish-task", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset metadata.get para retornar undefined (sem ID existente)
    mockMetadata.get.mockReturnValue(undefined);
    // Injetar token na env
    process.env[FAKE_ENV_VAR] = FAKE_ACCESS_TOKEN;
  });

  describe("PUB-01 — Imagem publicada", () => {
    it("publica imagem e retorna instagramMediaId, format e publishedAt", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      const result = await (publishTask as unknown as TaskRun).run(
        makeImagePayload(),
        baseRunCtx
      ) as { instagramMediaId: string; format: string; publishedAt: string };

      expect(result.instagramMediaId).toBe(FAKE_MEDIA_ID);
      expect(result.format).toBe("image");
      expect(result.publishedAt).toBeDefined();
      expect(new Date(result.publishedAt).toISOString()).toBe(result.publishedAt);
    });
  });

  describe("PUB-02 — Carrossel publicado", () => {
    it("publica carrossel e retorna format: carousel", async () => {
      mockPublishCarousel.mockResolvedValue(FAKE_MEDIA_ID);

      const result = await (publishTask as unknown as TaskRun).run(
        makeCarouselPayload(),
        baseRunCtx
      ) as { instagramMediaId: string; format: string };

      expect(result.instagramMediaId).toBe(FAKE_MEDIA_ID);
      expect(result.format).toBe("carousel");
    });
  });

  describe("PUB-03 — Reel publicado", () => {
    it("publica reel e retorna format: reel", async () => {
      mockPublishReel.mockResolvedValue(FAKE_MEDIA_ID);

      const result = await (publishTask as unknown as TaskRun).run(
        makeReelPayload(),
        baseRunCtx
      ) as { instagramMediaId: string; format: string };

      expect(result.instagramMediaId).toBe(FAKE_MEDIA_ID);
      expect(result.format).toBe("reel");
    });
  });

  describe("PUB-04 — Erros", () => {
    it("erro transitório: publishImage lança Error → task relança Error", async () => {
      mockPublishImage.mockRejectedValue(new Error("Erro transitório 500"));

      await expect(
        (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx)
      ).rejects.toThrow(Error);
    });

    it("erro transitório: não é AbortTaskRunError", async () => {
      mockPublishImage.mockRejectedValue(new Error("Erro transitório 500"));

      let thrownError: unknown;
      try {
        await (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx);
      } catch (e) {
        thrownError = e;
      }

      expect(thrownError).toBeInstanceOf(Error);
      expect(thrownError).not.toBeInstanceOf(AbortTaskRunError);
    });

    it("erro fatal: publishImage lança AbortTaskRunError → task relança AbortTaskRunError", async () => {
      mockPublishImage.mockRejectedValue(
        new AbortTaskRunError("Erro fatal código 190")
      );

      await expect(
        (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx)
      ).rejects.toThrow(AbortTaskRunError);
    });
  });

  describe("PUB-05 — Logger e metadata", () => {
    it("logger.info chamado com status 'publicado' e instagramMediaId", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx);

      const successLog = mockLogger.info.mock.calls.find(
        (call: unknown[]) => (call[1] as Record<string, unknown>)?.status === "publicado"
      );
      expect(successLog).toBeDefined();
      expect((successLog![1] as Record<string, unknown>).instagramMediaId).toBe(FAKE_MEDIA_ID);
    });

    it("logger.error chamado com status 'falhou' em erro fatal", async () => {
      mockPublishImage.mockRejectedValue(
        new AbortTaskRunError("Erro fatal token expirado")
      );

      await expect(
        (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx)
      ).rejects.toThrow(AbortTaskRunError);

      const errorLog = mockLogger.error.mock.calls.find(
        (call: unknown[]) => (call[1] as Record<string, unknown>)?.status === "falhou"
      );
      expect(errorLog).toBeDefined();
    });

    it("metadata.set chamado com status 'publicado' e instagramMediaId", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx);

      expect(mockMetadata.set).toHaveBeenCalledWith("status", "publicado");
      expect(mockMetadata.set).toHaveBeenCalledWith("instagramMediaId", FAKE_MEDIA_ID);
    });
  });

  describe("T-4-01 — Token NUNCA em logs", () => {
    it("nenhuma chamada a logger.info ou logger.error contém o accessToken", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx);

      const allLogCalls = [
        ...mockLogger.info.mock.calls,
        ...mockLogger.error.mock.calls,
      ];

      for (const call of allLogCalls) {
        const callStr = JSON.stringify(call);
        expect(callStr).not.toContain(FAKE_ACCESS_TOKEN);
      }
    });

    it("nenhuma chamada a metadata.set contém o accessToken", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx);

      for (const call of mockMetadata.set.mock.calls) {
        const callStr = JSON.stringify(call);
        expect(callStr).not.toContain(FAKE_ACCESS_TOKEN);
      }
    });
  });

  describe("T-4-02 — Proteção contra duplicação", () => {
    it("se metadata.get('instagramMediaId') retorna valor, NÃO chama MetaApiClient", async () => {
      mockMetadata.get.mockImplementation((key: string) => {
        if (key === "instagramMediaId") return "already-published-id";
        if (key === "publishedAt") return "2026-01-01T00:00:00.000Z";
        return undefined;
      });

      const result = await (publishTask as unknown as TaskRun).run(
        makeImagePayload(),
        baseRunCtx
      ) as { instagramMediaId: string };

      expect(mockPublishImage).not.toHaveBeenCalled();
      expect(result.instagramMediaId).toBe("already-published-id");
    });
  });

  describe("Validação de payload e config", () => {
    it("payload inválido (sem format) → AbortTaskRunError", async () => {
      await expect(
        (publishTask as unknown as TaskRun).run(
          {
            mediaUrl: "https://example.com/img.jpg",
            caption: "test",
            hashtags: [],
            clientConfig: baseClientConfig,
          },
          baseRunCtx
        )
      ).rejects.toThrow(AbortTaskRunError);
    });

    it("clientConfig inválido (clientId vazio) → AbortTaskRunError", async () => {
      const invalidConfig = { ...baseClientConfig, clientId: "" };
      await expect(
        (publishTask as unknown as TaskRun).run(
          makeImagePayload({ clientConfig: invalidConfig }),
          baseRunCtx
        )
      ).rejects.toThrow(AbortTaskRunError);
    });

    it("token ausente na env var → AbortTaskRunError", async () => {
      delete process.env[FAKE_ENV_VAR];

      await expect(
        (publishTask as unknown as TaskRun).run(makeImagePayload(), baseRunCtx)
      ).rejects.toThrow(AbortTaskRunError);
    });
  });

  describe("Caption montada corretamente", () => {
    it("caption final = caption + '\\n\\n' + hashtags com '#' prefixo", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(
        makeImagePayload({
          caption: "Texto base",
          hashtags: ["saude", "#bemestar"],
        }),
        baseRunCtx
      );

      expect(mockPublishImage).toHaveBeenCalledWith(
        "https://r2.example.com/image.jpg",
        "Texto base\n\n#saude #bemestar"
      );
    });

    it("sem hashtags: caption não tem '\\n\\n' no final", async () => {
      mockPublishImage.mockResolvedValue(FAKE_MEDIA_ID);

      await (publishTask as unknown as TaskRun).run(
        makeImagePayload({ caption: "Texto base", hashtags: [] }),
        baseRunCtx
      );

      expect(mockPublishImage).toHaveBeenCalledWith(
        "https://r2.example.com/image.jpg",
        "Texto base"
      );
    });
  });

  describe("Retry config correto", () => {
    it("task registrada com id 'publish-task'", () => {
      expect((publishTask as unknown as { id: string }).id).toBe("publish-task");
    });

    it("task registrada com maxAttempts: 5", () => {
      expect(
        (publishTask as unknown as { retry: { maxAttempts: number } }).retry.maxAttempts
      ).toBe(5);
    });

    it("task registrada com maxDuration: 600", () => {
      expect(
        (publishTask as unknown as { maxDuration: number }).maxDuration
      ).toBe(600);
    });
  });
});
