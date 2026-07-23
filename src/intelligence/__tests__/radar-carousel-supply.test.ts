// src/intelligence/__tests__/radar-carousel-supply.test.ts
//
// M-179 — GATE DE SUPRIMENTO do slot de CARROSSEL radar-first: um candidato
// x-text só é elegível se o post RE-RESOLVER pra 2+ fotos reais. Como as fotos
// NÃO ficam no banco (viral_candidates só guarda o thumb), o gate consulta o
// fxtwitter via fetchXPostForPrint — aqui mockado. db e resolvedor mockados =
// determinístico e SEM rede.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockWhere, mockFetchXPost } = vi.hoisted(() => ({
  mockWhere: vi.fn(),
  mockFetchXPost: vi.fn(),
}));

// db.select({...}).from(...).where(...) → resolve as linhas do teste.
vi.mock("../../db/client.js", () => ({
  db: {
    select: () => ({ from: () => ({ where: mockWhere }) }),
  },
}));
// O resolvedor do post do X (fotos reais) é a peça re-resolvida pelo gate.
vi.mock("../../media/x-post-print.js", () => ({
  fetchXPostForPrint: mockFetchXPost,
}));
// O módulo importa o juiz (radar-phrase) — inerte aqui.
vi.mock("../radar-phrase.js", () => ({ judgeAndPhraseBatch: vi.fn() }));

import { fetchAutoRadarCarouselCandidate } from "../radar-autopilot.js";

/** Linha x-text do banco (shape do fetch do gate). */
function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "xt-1",
    status: "new",
    videoUrl: null,
    score: 100,
    suggestedPhrase: "Análise própria da notícia.",
    sourcePlatform: "x-text",
    title: "Notícia com fotos",
    author: "@fonte",
    sourceUrl: "https://x.com/fonte/status/111",
    ...overrides,
  };
}

/** Resposta do resolvedor com N fotos. */
function post(nPhotos: number) {
  return {
    text: "texto",
    authorName: "Fonte",
    authorHandle: "fonte",
    avatarUrl: null,
    photoUrl: nPhotos > 0 ? "https://pbs.twimg.com/media/a.jpg" : null,
    photoUrls: Array.from(
      { length: nPhotos },
      (_, i) => `https://pbs.twimg.com/media/${i}.jpg`
    ),
  };
}

describe("fetchAutoRadarCarouselCandidate (M-179 gate de suprimento)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("candidato com 2+ fotos reais → elegível (o carrossel M-172 se sustenta)", async () => {
    mockWhere.mockResolvedValue([row({ id: "ok" })]);
    mockFetchXPost.mockResolvedValue(post(3));

    const chosen = await fetchAutoRadarCarouselCandidate("user-1");

    expect(chosen?.id).toBe("ok");
    expect(mockFetchXPost).toHaveBeenCalledWith("https://x.com/fonte/status/111");
  });

  it("candidato com só 1 foto → NÃO elegível (é trabalho do slot de imagem/print)", async () => {
    mockWhere.mockResolvedValue([row({ id: "one-photo" })]);
    mockFetchXPost.mockResolvedValue(post(1));

    expect(await fetchAutoRadarCarouselCandidate("user-1")).toBeNull();
  });

  it("candidato sem fotos → NÃO elegível", async () => {
    mockWhere.mockResolvedValue([row()]);
    mockFetchXPost.mockResolvedValue(post(0));

    expect(await fetchAutoRadarCarouselCandidate("user-1")).toBeNull();
  });

  it("testa por ORDEM DE SCORE e para no PRIMEIRO com 2+ fotos", async () => {
    mockWhere.mockResolvedValue([
      row({ id: "low", score: 10, sourceUrl: "u-low" }),
      row({ id: "high", score: 900, sourceUrl: "u-high" }),
    ]);
    // O de MAIOR score (high) é testado 1º e já passa (2 fotos) → o low nem é
    // consultado.
    mockFetchXPost.mockImplementation(async (url: string) =>
      url === "u-high" ? post(2) : post(0)
    );

    const chosen = await fetchAutoRadarCarouselCandidate("user-1");

    expect(chosen?.id).toBe("high");
    expect(mockFetchXPost).toHaveBeenCalledTimes(1);
    expect(mockFetchXPost).toHaveBeenCalledWith("u-high");
  });

  it("pula o candidato de maior score sem fotos e escolhe o próximo elegível", async () => {
    mockWhere.mockResolvedValue([
      row({ id: "high-nophoto", score: 900, sourceUrl: "u-high" }),
      row({ id: "mid-photos", score: 500, sourceUrl: "u-mid" }),
    ]);
    mockFetchXPost.mockImplementation(async (url: string) =>
      url === "u-mid" ? post(3) : post(0)
    );

    const chosen = await fetchAutoRadarCarouselCandidate("user-1");

    expect(chosen?.id).toBe("mid-photos");
  });

  it("falha na resolução (rede/fxtwitter fora) pula o candidato, não lança", async () => {
    mockWhere.mockResolvedValue([
      row({ id: "broken", score: 900, sourceUrl: "u-broken" }),
      row({ id: "good", score: 500, sourceUrl: "u-good" }),
    ]);
    mockFetchXPost.mockImplementation(async (url: string) => {
      if (url === "u-broken") throw new Error("fxtwitter fora");
      return post(2);
    });

    const chosen = await fetchAutoRadarCarouselCandidate("user-1");

    expect(chosen?.id).toBe("good");
  });

  it("sem candidatos x-text → null (o slot cai na geração normal)", async () => {
    mockWhere.mockResolvedValue([row({ sourcePlatform: "reddit" })]);

    expect(await fetchAutoRadarCarouselCandidate("user-1")).toBeNull();
    expect(mockFetchXPost).not.toHaveBeenCalled();
  });
});
