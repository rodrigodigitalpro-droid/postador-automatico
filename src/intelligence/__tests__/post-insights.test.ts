import { describe, it, expect } from "vitest";
import {
  parseInsightsResponse,
  parseMediaFields,
  computeEngagementRate,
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
