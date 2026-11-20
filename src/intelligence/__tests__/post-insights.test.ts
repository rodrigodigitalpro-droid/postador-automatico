import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parseInsightsResponse,
  parseMediaFields,
  computeEngagementRate,
  parseReelInsightsResponse,
  fetchMediaInsights,
  type PostMetrics,
} from "../post-insights.js";

describe("parseInsightsResponse", () => {
  it("extrai reach, saved e shares pelo nome", () => {
    const raw = {
      data: [
        { name: "reach", values: [{ value: 1200 }] },
        { name: "saved", values: [{ value: 45 }] },
        { name: "shares", values: [{ value: 12 }] },
        { name: "total_interactions", values: [{ value: 999 }] },
      ],
    };
    const parsed = parseInsightsResponse(raw);
    expect(parsed.reach).toBe(1200);
    expect(parsed.saves).toBe(45);
    expect(parsed.shares).toBe(12);
  });

  it("retorna null para métricas ausentes", () => {
    const parsed = parseInsightsResponse({ data: [] });
    expect(parsed.reach).toBeNull();
    expect(parsed.saves).toBeNull();
    expect(parsed.shares).toBeNull();
  });

  it("tolera data ausente", () => {
    const parsed = parseInsightsResponse({});
    expect(parsed.reach).toBeNull();
  });
});

describe("parseMediaFields", () => {
  it("mapeia like_count, comments_count e permalink", () => {
    const parsed = parseMediaFields({
      like_count: 300,
      comments_count: 25,
      permalink: "https://www.instagram.com/p/ABC123/",
    });
    expect(parsed.likes).toBe(300);
    expect(parsed.comments).toBe(25);
    // M-110 #permalink — link real do post vem no mesmo GET de campos.
    expect(parsed.permalink).toBe("https://www.instagram.com/p/ABC123/");
  });

  it("retorna null para campos ausentes (inclui permalink vazio)", () => {
    const parsed = parseMediaFields({});
    expect(parsed.likes).toBeNull();
    expect(parsed.comments).toBeNull();
    expect(parsed.permalink).toBeNull();
    expect(parseMediaFields({ permalink: "" }).permalink).toBeNull();
  });
});

describe("computeEngagementRate", () => {
  function m(p: Partial<PostMetrics>): PostMetrics {
    return {
      reach: null,
      impressions: null,
      likes: null,
      comments: null,
      saves: null,
      shares: null,
      permalink: null,
      ...p,
    };
  }

  it("calcula (interações)/reach", () => {
    const rate = computeEngagementRate(
      m({ reach: 1000, likes: 80, comments: 10, saves: 8, shares: 2 })
    );
    expect(rate).toBeCloseTo(0.1, 5);
  });

  it("retorna null quando tudo é desconhecido", () => {
    expect(computeEngagementRate(m({}))).toBeNull();
  });

  it("usa as interações como denominador quando reach é 0/desconhecido", () => {
    // sem reach: denom = max(interações,1) = 50 → taxa 1.0
    const rate = computeEngagementRate(m({ likes: 50 }));
    expect(rate).toBe(1);
  });

  it("trata métricas parcialmente conhecidas como zero nas interações", () => {
    const rate = computeEngagementRate(m({ reach: 100, likes: 10 }));
    expect(rate).toBeCloseTo(0.1, 5);
  });
});

// ── M-229 — métricas de REEL (views + tempo médio assistido) ──
describe("parseReelInsightsResponse (M-229)", () => {
  it("extrai views e ig_reels_avg_watch_time (ms arredondado)", () => {
    const parsed = parseReelInsightsResponse({
      data: [
        { name: "views", values: [{ value: 5400 }] },
        { name: "ig_reels_avg_watch_time", values: [{ value: 8123.6 }] },
      ],
    });
    expect(parsed.views).toBe(5400);
    expect(parsed.avgWatchMs).toBe(8124);
  });

  it("retorna null quando as métricas não vieram", () => {
    const parsed = parseReelInsightsResponse({});
    expect(parsed.views).toBeNull();
    expect(parsed.avgWatchMs).toBeNull();
  });
});

describe("fetchMediaInsights — 3ª chamada de reel (M-229)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function jsonRes(body: unknown, ok = true): Response {
    return { ok, json: async () => body } as unknown as Response;
  }

  /** fetch falso: campos e /insights base respondem; reel conforme `reel`. */
  function stubFetch(reel: "ok" | "http-error" | "throw") {
    const fn = vi.fn(async (url: string) => {
      if (url.includes("ig_reels_avg_watch_time")) {
        if (reel === "throw") throw new Error("timeout");
        if (reel === "http-error") return jsonRes({ error: { message: "x" } }, false);
        return jsonRes({
          data: [
            { name: "views", values: [{ value: 900 }] },
            { name: "ig_reels_avg_watch_time", values: [{ value: 4200 }] },
          ],
        });
      }
      if (url.includes("/insights")) {
        return jsonRes({
          data: [
            { name: "reach", values: [{ value: 700 }] },
            { name: "saved", values: [{ value: 7 }] },
            { name: "shares", values: [{ value: 3 }] },
          ],
        });
      }
      return jsonRes({ like_count: 50, comments_count: 4, permalink: "https://ig/p/X/" });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  it("grava views/avgWatchMs quando a chamada de reel responde", async () => {
    stubFetch("ok");
    const m = await fetchMediaInsights("123", "tok", { reelMetrics: true });
    expect(m.views).toBe(900);
    expect(m.avgWatchMs).toBe(4200);
    expect(m.reach).toBe(700);
    expect(m.likes).toBe(50);
  });

  it.each(["http-error", "throw"] as const)(
    "chamada de reel falhando (%s) não derruba as demais métricas",
    async (mode) => {
      stubFetch(mode);
      const m = await fetchMediaInsights("123", "tok", { reelMetrics: true });
      expect(m.views).toBeNull();
      expect(m.avgWatchMs).toBeNull();
      expect(m.reach).toBe(700);
      expect(m.saves).toBe(7);
      expect(m.likes).toBe(50);
      expect(m.permalink).toBe("https://ig/p/X/");
    }
  );

  it("sem reelMetrics não faz a 3ª chamada", async () => {
    const fn = stubFetch("ok");
    const m = await fetchMediaInsights("123", "tok");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(m.views).toBeUndefined();
  });
});
