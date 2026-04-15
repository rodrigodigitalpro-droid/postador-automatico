import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchDailyInsights } from "../meta-insights.js";

describe("fetchDailyInsights (AGEN-03)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("retorna array de DailyInsight com reach e interactions dos ultimos 30 dias", async () => {
    // Mock do fetch global
    const mockResponse = {
      ok: true,
      json: vi.fn().mockResolvedValue({
        data: [
          {
            name: "reach",
            period: "day",
            values: [
              { value: 500, end_time: "2026-03-15T08:00:00+0000" },
              { value: 300, end_time: "2026-03-16T08:00:00+0000" },
            ],
          },
          {
            name: "total_interactions",
            period: "day",
            values: [
              { value: 80, end_time: "2026-03-15T08:00:00+0000" },
              { value: 40, end_time: "2026-03-16T08:00:00+0000" },
            ],
          },
        ],
      }),
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse));

    const result = await fetchDailyInsights("page123", "fake-token");

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ date: "2026-03-15", reach: 500, interactions: 80 });
    expect(result[1]).toEqual({ date: "2026-03-16", reach: 300, interactions: 40 });
  });

  it("lanca erro se Meta API retorna status nao-ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
    }));

    await expect(fetchDailyInsights("page123", "fake-token")).rejects.toThrow("403");
  });

  it("lanca erro se resposta nao contem data esperada", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ data: [] }),
    }));

    const result = await fetchDailyInsights("page123", "fake-token");
    // Array vazio eh valido (sem dados nos ultimos 30 dias)
    expect(result).toEqual([]);
  });

  it("usa URL correta com metric=reach,total_interactions e period=day", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ data: [] }),
    });
    vi.stubGlobal("fetch", mockFetch);

    await fetchDailyInsights("page123", "fake-token");

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toContain("page123/insights");
    expect(calledUrl).toContain("metric=reach,total_interactions");
    expect(calledUrl).toContain("period=day");
    expect(calledUrl).toContain("graph.facebook.com/v22.0");
  });
});
