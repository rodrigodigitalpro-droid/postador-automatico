import { describe, it, expect, vi } from "vitest";
import { produceMedia, type ProduceMediaTasks } from "../produce-media.js";
import type { GeneratedContent } from "../../schemas/generated-content.js";
import type { ClientConfig } from "../../schemas/client-config.js";

const baseConfig = {
  clientId: "test-client",
  nicho: "saude",
  tom: "casual",
  idioma: "pt-BR",
  frequencia: 3,
  modoAgendamento: "manual",
  instagram: { pageId: "ig-123", accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST" },
} as unknown as ClientConfig;

function makeTasks(overrides: Partial<ProduceMediaTasks> = {}): ProduceMediaTasks {
  return {
    imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
      ok: true,
      output: { url: "https://r2.example.com/img.png" },
    })),
    carouselTask: vi.fn<ProduceMediaTasks["carouselTask"]>(async () => ({
      ok: true,
      output: { urls: ["https://r2.example.com/1.png", "https://r2.example.com/2.png"] },
    })),
    videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
      ok: true,
      output: { url: "https://r2.example.com/vid.mp4", durationMs: 30000 },
    })),
    ...overrides,
  };
}

describe("produceMedia", () => {
  it("image → { format: 'image', mediaUrl } e chama só imageTask", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "image",
      mediaUrl: "https://r2.example.com/img.png",
    });
    expect(tasks.imageTask).toHaveBeenCalledTimes(1);
    expect(tasks.carouselTask).toHaveBeenCalledTimes(0);
    expect(tasks.videoTask).toHaveBeenCalledTimes(0);
  });

  it("carousel → { format: 'carousel', mediaUrls, slides }", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "carousel",
      slides: ["s1", "s2"],
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "carousel",
      mediaUrls: ["https://r2.example.com/1.png", "https://r2.example.com/2.png"],
      slides: ["s1", "s2"],
    });
    expect(tasks.carouselTask).toHaveBeenCalledWith(
      expect.objectContaining({ slides: ["s1", "s2"], clientConfig: baseConfig })
    );
  });

  it("carousel template 'thread' (W-28) → repassa o template para carouselTask", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "carousel",
      template: "thread",
      slides: ["t1", "t2"],
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(tasks.carouselTask).toHaveBeenCalledWith(
      expect.objectContaining({ template: "thread", slides: ["t1", "t2"] })
    );
  });

  it("video → { format: 'reel', mediaUrl, durationMs } (Contract 1) e script→slides (Contract 2)", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "video",
      script: "Frase um. Frase dois. Frase tres.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "reel",
      mediaUrl: "https://r2.example.com/vid.mp4",
      durationMs: 30000,
    });
    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.slides).toEqual(["Frase um.", "Frase dois.", "Frase tres."]);
  });

  it("video M-75: alinha brollQueries/brollDomains ao nº de cenas pós-split", async () => {
    const tasks = makeTasks();
    const content = {
      format: "video",
      script: "Frase um. Frase dois. Frase tres.", // → 3 cenas
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
      brollQueries: ["chatgpt code screen", "person editing canva"], // 2 → completa p/ 3 com ""
      brollDomains: ["chatgpt.com", "canva.com", "notion.so", "extra.com"], // 4 → trunca p/ 3
    } as GeneratedContent;

    await produceMedia(content, baseConfig, baseConfig, tasks);

    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.brollQueries).toEqual(["chatgpt code screen", "person editing canva", ""]);
    expect(call.brollDomains).toEqual(["chatgpt.com", "canva.com", "notion.so"]);
  });

  it("video sem brollQueries/brollDomains → undefined (cai no nicho, comportamento atual)", async () => {
    const tasks = makeTasks();
    const content = {
      format: "video",
      script: "Uma frase só.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    } as GeneratedContent;

    await produceMedia(content, baseConfig, baseConfig, tasks);

    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.brollQueries).toBeUndefined();
    expect(call.brollDomains).toBeUndefined();
  });

  it("task falha (ok:false) → lança Error", async () => {
    const tasks = makeTasks({
      imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
        ok: false,
        error: "boom",
      })),
    });
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    await expect(
      produceMedia(content, baseConfig, baseConfig, tasks)
    ).rejects.toThrow(/image-task falhou/);
  });
});
