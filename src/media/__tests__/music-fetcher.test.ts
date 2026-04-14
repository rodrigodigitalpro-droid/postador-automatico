import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("music-fetcher", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("deve retornar null se PIXABAY_API_KEY nao configurada", async () => {
    delete process.env.PIXABAY_API_KEY;
    const { fetchBackgroundMusic } = await import("../music-fetcher.js");
    const result = await fetchBackgroundMusic("saude");
    expect(result).toBeNull();
  });

  it("deve retornar null se API retornar erro", async () => {
    process.env.PIXABAY_API_KEY = "fake-key";
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
    }) as unknown as typeof fetch;

    const { fetchBackgroundMusic } = await import("../music-fetcher.js");
    const result = await fetchBackgroundMusic("saude");
    expect(result).toBeNull();
  });
});
