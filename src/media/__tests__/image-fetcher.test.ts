import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { photoQueryForNiche } from "../image-fetcher.js";

// M-39: isola a memória anti-repetição — o driver do banco também usa fetch,
// e sem este mock ele consumiria as respostas mockadas da Pixabay.
vi.mock("../media-usage.js", () => ({
  getRecentlyUsed: vi.fn(async () => new Set<string>()),
  recordUsage: vi.fn(async () => {}),
}));

describe("photoQueryForNiche", () => {
  it("mapeia nicho de emagrecimento para query visual de saúde", () => {
    expect(photoQueryForNiche("emagrecimento e vida saudável")).toContain(
      "healthy"
    );
  });

  it("prefere o match mais específico (chave mais longa)", () => {
    // "programacao" deve vencer "tech" se ambos aparecerem; aqui só dev
    expect(photoQueryForNiche("programação web")).toContain("code");
  });

  it("é case-insensitive", () => {
    expect(photoQueryForNiche("FITNESS")).toContain("workout");
  });

  it("cai para query default quando o nicho é desconhecido", () => {
    expect(photoQueryForNiche("xyz inexistente")).toBe(
      "abstract premium minimal background"
    );
  });
});

describe("fetchPixabayPhoto", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("retorna null se PIXABAY_API_KEY ausente", async () => {
    delete process.env.PIXABAY_API_KEY;
    const { fetchPixabayPhoto } = await import("../image-fetcher.js");
    expect(await fetchPixabayPhoto("saude")).toBeNull();
  });

  it("retorna null se a API responder erro", async () => {
    process.env.PIXABAY_API_KEY = "fake-key";
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    }) as unknown as typeof fetch;
    const { fetchPixabayPhoto } = await import("../image-fetcher.js");
    expect(await fetchPixabayPhoto("saude")).toBeNull();
  });

  it("retorna null se não houver fotos", async () => {
    process.env.PIXABAY_API_KEY = "fake-key";
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ hits: [] }),
    }) as unknown as typeof fetch;
    const { fetchPixabayPhoto } = await import("../image-fetcher.js");
    expect(await fetchPixabayPhoto("saude")).toBeNull();
  });

  it("baixa e retorna Buffer da foto selecionada", async () => {
    process.env.PIXABAY_API_KEY = "fake-key";
    const fakeBytes = new Uint8Array([1, 2, 3, 4]).buffer;
    global.fetch = vi
      .fn()
      // 1ª chamada: API JSON com hits
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          hits: [{ largeImageURL: "https://img/1.jpg" }],
        }),
      })
      // 2ª chamada: download binário da foto
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => fakeBytes,
      }) as unknown as typeof fetch;

    const { fetchPixabayPhoto } = await import("../image-fetcher.js");
    const result = await fetchPixabayPhoto("fitness", { index: 0 });
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result?.length).toBe(4);
  });
});
