import { describe, it, expect, vi, beforeEach } from "vitest";

// ---- vi.hoisted: declarar mocks ANTES do hoisting de vi.mock ----
const {
  mockLogger,
  mockGenerateTriggerAndWait,
  mockImageTriggerAndWait,
  mockCarouselTriggerAndWait,
  mockVideoTriggerAndWait,
  mockPublishTriggerAndWait,
} = vi.hoisted(() => ({
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
  },
  mockGenerateTriggerAndWait: vi.fn(),
  mockImageTriggerAndWait: vi.fn(),
  mockCarouselTriggerAndWait: vi.fn(),
  mockVideoTriggerAndWait: vi.fn(),
  mockPublishTriggerAndWait: vi.fn(),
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
    AbortTaskRunError: ActualAbort,
  };
});

// Mock das tasks dependentes
vi.mock("../../../trigger/generate-content.js", () => ({
  generateContentTask: {
    triggerAndWait: mockGenerateTriggerAndWait,
  },
}));

vi.mock("../../../trigger/image-task.js", () => ({
  imageTask: {
    triggerAndWait: mockImageTriggerAndWait,
  },
}));

vi.mock("../../../trigger/carousel-task.js", () => ({
  carouselTask: {
    triggerAndWait: mockCarouselTriggerAndWait,
  },
}));

vi.mock("../../../trigger/video-task.js", () => ({
  videoTask: {
    triggerAndWait: mockVideoTriggerAndWait,
  },
}));

vi.mock("../../../trigger/publish-task.js", () => ({
  publishTask: {
    triggerAndWait: mockPublishTriggerAndWait,
  },
}));

// Importar AbortTaskRunError DEPOIS dos mocks
import { AbortTaskRunError } from "@trigger.dev/sdk";

// Importar a task DEPOIS dos mocks
import { pipelineRunTask } from "../../../trigger/pipeline-run.js";

// Importar scriptToSlides para testes diretos
import { scriptToSlides } from "../script-to-slides.js";

// ---- Helpers ----

const baseClientConfig = {
  clientId: "test-client",
  nicho: "saude",
  tom: "casual" as const,
  idioma: "pt-BR" as const,
  frequencia: 3,
  modoAgendamento: "manual" as const,
  instagram: {
    pageId: "ig-page-123",
    accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST",
  },
};

const baseRunCtx = {
  ctx: {
    attempt: { number: 1 },
  },
};

const FAKE_PUBLISH_RESULT = {
  instagramMediaId: "instagram-media-123",
  format: "image" as const,
  publishedAt: "2026-04-14T00:00:00.000Z",
};

type TaskRun = { run: (payload: unknown, ctx: unknown) => Promise<unknown> };

// ---- Testes ----

describe("pipeline-run", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default: publish sempre retorna ok
    mockPublishTriggerAndWait.mockResolvedValue({
      ok: true,
      output: FAKE_PUBLISH_RESULT,
    });
  });

  describe("ORC-02 — Roteamento por formato", () => {
    it("format: 'image' → chama imageTask.triggerAndWait, NAO carousel nem video", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "image",
          script: "Texto de imagem.",
          caption: "Cap",
          hashtags: ["h1", "h2", "h3", "h4", "h5"],
        },
      });
      mockImageTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/img.png" },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      expect(mockImageTriggerAndWait).toHaveBeenCalledTimes(1);
      expect(mockCarouselTriggerAndWait).toHaveBeenCalledTimes(0);
      expect(mockVideoTriggerAndWait).toHaveBeenCalledTimes(0);
    });

    it("format: 'carousel' → chama carouselTask.triggerAndWait, NAO image nem video", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "carousel",
          slides: ["S1", "S2", "S3"],
          caption: "Cap",
          hashtags: ["h1", "h2", "h3", "h4", "h5"],
        },
      });
      mockCarouselTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { urls: ["url1", "url2", "url3"] },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      expect(mockCarouselTriggerAndWait).toHaveBeenCalledTimes(1);
      expect(mockImageTriggerAndWait).toHaveBeenCalledTimes(0);
      expect(mockVideoTriggerAndWait).toHaveBeenCalledTimes(0);
    });

    it("format: 'video' → chama videoTask.triggerAndWait, NAO image nem carousel", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "video",
          script: "Frase um. Frase dois. Frase tres.",
          caption: "Cap",
          hashtags: ["h1", "h2", "h3", "h4", "h5"],
        },
      });
      mockVideoTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/vid.mp4", durationMs: 30000 },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      expect(mockVideoTriggerAndWait).toHaveBeenCalledTimes(1);
      expect(mockImageTriggerAndWait).toHaveBeenCalledTimes(0);
      expect(mockCarouselTriggerAndWait).toHaveBeenCalledTimes(0);
    });
  });

  describe("Contratos de interface", () => {
    it("Contract 1: format 'video' → publish recebe format 'reel' (NAO 'video')", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "video",
          script: "Frase um. Frase dois. Frase tres.",
          caption: "Cap",
          hashtags: ["h1", "h2", "h3"],
        },
      });
      mockVideoTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/vid.mp4", durationMs: 30000 },
      });
      mockPublishTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { instagramMediaId: "123", format: "reel", publishedAt: "2026-04-14T00:00:00.000Z" },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      const publishCall = mockPublishTriggerAndWait.mock.calls[0][0];
      expect(publishCall.format).toBe("reel");
      expect(publishCall.format).not.toBe("video");
    });

    it("Contract 2: format 'video' → script convertido para slides via scriptToSlides()", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "video",
          script: "A. B. C.",
          caption: "Cap",
          hashtags: ["h1"],
        },
      });
      mockVideoTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/vid.mp4", durationMs: 10000 },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      const videoCall = mockVideoTriggerAndWait.mock.calls[0][0];
      expect(videoCall.slides).toEqual(["A.", "B.", "C."]);
    });

    it("Contract 3: image → mediaUrl (nao url); carousel → mediaUrls (nao urls)", async () => {
      // Test image contract
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "image",
          script: "Script.",
          caption: "Cap",
          hashtags: ["h1"],
        },
      });
      mockImageTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/img.png" },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      const imagePublishCall = mockPublishTriggerAndWait.mock.calls[0][0];
      expect(imagePublishCall.mediaUrl).toBe("https://r2.example.com/img.png");
      expect(imagePublishCall.url).toBeUndefined();

      // Reset mocks for carousel test
      vi.clearAllMocks();
      mockPublishTriggerAndWait.mockResolvedValue({
        ok: true,
        output: FAKE_PUBLISH_RESULT,
      });

      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "carousel",
          slides: ["S1", "S2", "S3"],
          caption: "Cap",
          hashtags: ["h1"],
        },
      });
      mockCarouselTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { urls: ["url1", "url2", "url3"] },
      });

      await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      );

      const carouselPublishCall = mockPublishTriggerAndWait.mock.calls[0][0];
      expect(carouselPublishCall.mediaUrls).toEqual(["url1", "url2", "url3"]);
      expect(carouselPublishCall.urls).toBeUndefined();
    });
  });

  describe("ORC-01 — Fluxo completo sem intervencao", () => {
    it("pipeline-run chama generate → produce → publish em sequencia e retorna PublishResult", async () => {
      const callOrder: string[] = [];

      mockGenerateTriggerAndWait.mockImplementation(async () => {
        callOrder.push("generate");
        return {
          ok: true,
          output: {
            format: "image",
            script: "Script.",
            caption: "Cap",
            hashtags: ["h1"],
          },
        };
      });
      mockImageTriggerAndWait.mockImplementation(async () => {
        callOrder.push("image");
        return {
          ok: true,
          output: { url: "https://r2.example.com/img.png" },
        };
      });
      mockPublishTriggerAndWait.mockImplementation(async () => {
        callOrder.push("publish");
        return {
          ok: true,
          output: FAKE_PUBLISH_RESULT,
        };
      });

      const result = await (pipelineRunTask as unknown as TaskRun).run(
        { clientConfig: baseClientConfig },
        baseRunCtx
      ) as typeof FAKE_PUBLISH_RESULT;

      expect(callOrder).toEqual(["generate", "image", "publish"]);
      expect(result.instagramMediaId).toBe(FAKE_PUBLISH_RESULT.instagramMediaId);
    });
  });

  describe("Error handling — pipeline nao silencia falhas", () => {
    it("generate-content falha → erro logado e relancado", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: false,
        error: "API error",
      });

      await expect(
        (pipelineRunTask as unknown as TaskRun).run(
          { clientConfig: baseClientConfig },
          baseRunCtx
        )
      ).rejects.toThrow(Error);

      expect(mockLogger.error).toHaveBeenCalled();
    });

    it("media task (image) falha → erro logado e relancado", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "image",
          script: "Script.",
          caption: "Cap",
          hashtags: ["h1"],
        },
      });
      mockImageTriggerAndWait.mockResolvedValue({
        ok: false,
        error: "Pillow crash",
      });

      await expect(
        (pipelineRunTask as unknown as TaskRun).run(
          { clientConfig: baseClientConfig },
          baseRunCtx
        )
      ).rejects.toThrow(Error);

      expect(mockLogger.error).toHaveBeenCalled();
    });

    it("publish-task falha → erro logado e relancado", async () => {
      mockGenerateTriggerAndWait.mockResolvedValue({
        ok: true,
        output: {
          format: "image",
          script: "Script.",
          caption: "Cap",
          hashtags: ["h1"],
        },
      });
      mockImageTriggerAndWait.mockResolvedValue({
        ok: true,
        output: { url: "https://r2.example.com/img.png" },
      });
      mockPublishTriggerAndWait.mockResolvedValue({
        ok: false,
        error: "Meta API down",
      });

      await expect(
        (pipelineRunTask as unknown as TaskRun).run(
          { clientConfig: baseClientConfig },
          baseRunCtx
        )
      ).rejects.toThrow(Error);

      expect(mockLogger.error).toHaveBeenCalled();
    });

    it("clientConfig invalido → AbortTaskRunError (nao retenta)", async () => {
      const invalidConfig = { ...baseClientConfig, clientId: "" };

      await expect(
        (pipelineRunTask as unknown as TaskRun).run(
          { clientConfig: invalidConfig },
          baseRunCtx
        )
      ).rejects.toThrow(AbortTaskRunError);
    });
  });
});

describe("scriptToSlides", () => {
  it("split por pontuacao final", () => {
    expect(scriptToSlides("Frase um. Frase dois. Frase tres.")).toEqual([
      "Frase um.",
      "Frase dois.",
      "Frase tres.",
    ]);
  });

  it("fallback para virgula quando < 3 frases", () => {
    const result = scriptToSlides("parte um, parte dois, parte tres, parte quatro");
    expect(result.length).toBeGreaterThanOrEqual(3);
  });

  it("merge pares quando > 15 slides", () => {
    const longScript = Array.from({ length: 20 }, (_, i) => `Frase ${i + 1}.`).join(" ");
    const result = scriptToSlides(longScript);
    expect(result.length).toBeLessThanOrEqual(15);
  });
});
