import { describe, it, expect, vi, afterEach } from "vitest";

// AUD-F9 — testa o RETRY de rede do fetchPexelsPhoto. Mockamos os módulos de
// usage/relevância pra isolar a lógica de rede (sem banco, sem cálculo real de
// score) e controlamos o `fetch` global.
vi.mock("../media-usage.js", () => ({
  getRecentlyUsed: vi.fn().mockResolvedValue(new Set<string>()),
  recordUsage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../image-relevance.js", () => ({
  hasDeniedTag: vi.fn().mockReturnValue(false),
  // Ranking identidade (mantém ordem); score alto pra passar o piso sempre.
  rankByRelevance: vi.fn((pool: unknown[]) => pool),
  relevanceScore: vi.fn().mockReturnValue(10),
  // M-106 #1 — piso duplo: o fetcher agora exige também strongScore >= 1.
  strongScore: vi.fn().mockReturnValue(10),
}));

import { fetchPexelsPhoto } from "../pexels-fetcher.js";

const abOf = (s: string) => {
  const u8 = new TextEncoder().encode(s);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
};

// Resposta OK da busca do Pexels com 1 foto utilizável.
const searchOk = {
  ok: true,
  status: 200,
  json: async () => ({
    photos: [
      {
        id: 1,
        alt: "person coding on a laptop",
        url: "https://www.pexels.com/photo/person-coding-1/",
        src: { large2x: "https://img.pexels.com/photo-1.jpg" },
      },
    ],
  }),
};

const imgOk = { ok: true, status: 200, arrayBuffer: async () => abOf("jpeg-bytes") };

describe("fetchPexelsPhoto — retry de rede (AUD-F9)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.PEXELS_API_KEY;
  });

  it("retenta 1x quando o fetch da BUSCA rejeita (timeout de rede) e recupera", async () => {
    process.env.PEXELS_API_KEY = "key";
    const fetchMock = vi
      .fn()
      // 1ª chamada (busca) rejeita — simula AbortError/timeout de rede.
      .mockRejectedValueOnce(new Error("The operation was aborted"))
      // retry da busca → OK; depois o download → OK.
      .mockResolvedValueOnce(searchOk)
      .mockResolvedValueOnce(imgOk);
    vi.stubGlobal("fetch", fetchMock);

    const buf = await fetchPexelsPhoto("coding", { minScore: 1 });

    expect(buf).toBeInstanceOf(Buffer);
    expect(buf?.toString()).toBe("jpeg-bytes");
    // busca(falha) + busca(retry) + download = 3 chamadas.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("NÃO retenta em resposta HTTP 4xx (falha determinística) → null", async () => {
    process.env.PEXELS_API_KEY = "key";
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);

    const buf = await fetchPexelsPhoto("coding");

    expect(buf).toBeNull();
    // 4xx resolve → sem retry: exatamente 1 chamada.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retenta 1x no download da foto quando ele rejeita por rede", async () => {
    process.env.PEXELS_API_KEY = "key";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(searchOk) // busca OK
      .mockRejectedValueOnce(new Error("network error")) // download rejeita
      .mockResolvedValueOnce(imgOk); // retry do download OK
    vi.stubGlobal("fetch", fetchMock);

    const buf = await fetchPexelsPhoto("coding", { minScore: 1 });

    expect(buf?.toString()).toBe("jpeg-bytes");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("dois erros de rede seguidos (esgota o retry) → null (contrato preservado)", async () => {
    process.env.PEXELS_API_KEY = "key";
    const fetchMock = vi.fn().mockRejectedValue(new Error("timeout"));
    vi.stubGlobal("fetch", fetchMock);

    const buf = await fetchPexelsPhoto("coding");

    expect(buf).toBeNull(); // nunca lança
    // busca(falha) + busca(retry falha) = 2 chamadas; para aí (catch externo).
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sem PEXELS_API_KEY → null sem tocar a rede", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const buf = await fetchPexelsPhoto("coding");

    expect(buf).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
