// src/intelligence/__tests__/account-insights-m244.test.ts
//
// M-244 — insights diários da CONTA (espectadores e engajadores por dia).
// Formato da resposta conforme a doc oficial (lida em 25/11/2026): com
// metric_type=total_value o número fica em data[i].total_value.value.
import { describe, it, expect, vi } from "vitest";
import {
  janelaDiaBrt,
  diasParaColetar,
  parseAccountInsights,
  fetchAccountDailyMetrics,
  ACCOUNT_DAILY_METRICS,
} from "../account-insights.js";

describe("M-244 — dias e janelas em BRT", () => {
  it("o dia BRT começa às 03:00 UTC e dura 24 h", () => {
    const { since, until } = janelaDiaBrt("2026-11-24");
    expect(new Date(since * 1000).toISOString()).toBe("2026-11-24T03:00:00.000Z");
    expect(until - since).toBe(86_400);
  });
  it("coleta os 3 dias COMPLETOS anteriores, ontem primeiro (hoje está incompleto)", () => {
    // 25/11 às 08:40 BRT = 11:40 UTC
    expect(diasParaColetar(new Date("2026-11-25T11:40:00Z"))).toEqual(["2026-11-24", "2026-11-23", "2026-11-22"]);
  });
  it("de madrugada UTC ainda é o dia anterior em BRT", () => {
    // 25/11 01:00 UTC = 24/11 22:00 BRT → ontem é 23/11
    expect(diasParaColetar(new Date("2026-11-25T01:00:00Z"), 1)).toEqual(["2026-11-23"]);
  });
});

describe("M-244 — leitura da resposta", () => {
  it("total_value.value (formato da doc) e métrica desconhecida ignorada", () => {
    const r = parseAccountInsights({
      data: [
        { name: "reach", period: "day", total_value: { value: 224 } },
        { name: "views", total_value: { value: 812 } },
        { name: "impressions", total_value: { value: 9 } },
      ],
    });
    expect(r).toEqual({ reach: 224, views: 812 });
  });
  it("values[0].value como reserva (formato time_series)", () => {
    expect(parseAccountInsights({ data: [{ name: "shares", values: [{ value: 3 }] }] })).toEqual({ shares: 3 });
  });
  it("lixo não quebra", () => {
    expect(parseAccountInsights(null)).toEqual({});
    expect(parseAccountInsights({ data: "x" })).toEqual({});
  });
});

describe("M-244 — chamada com reserva métrica a métrica", () => {
  const resposta = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("chamada combinada OK → 1 requisição com todas as métricas e o dia certo", async () => {
    const fetchFn = vi.fn(async () =>
      resposta({ data: ACCOUNT_DAILY_METRICS.map((m, i) => ({ name: m, total_value: { value: i } })) })
    ) as unknown as typeof fetch;
    const r = await fetchAccountDailyMetrics("1784", "TOKEN-SECRETO", "2026-11-24", fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const u = new URL(String((fetchFn as any).mock.calls[0][0]));
    expect(u.searchParams.get("metric")).toBe(ACCOUNT_DAILY_METRICS.join(","));
    expect(u.searchParams.get("metric_type")).toBe("total_value");
    expect(u.searchParams.get("since")).toBe(String(Date.UTC(2026, 10, 24, 3) / 1000));
    expect(r?.accounts_engaged).toBe(2);
  });

  it("uma métrica não suportada derruba a combinada → refaz uma a uma e guarda o resto", async () => {
    const fetchFn = vi.fn(async (u: string) => {
      const metric = new URL(u).searchParams.get("metric")!;
      if (metric.includes(",") || metric === "views") return resposta({ error: { message: "(#100) metric views" } }, 400);
      return resposta({ data: [{ name: metric, total_value: { value: 7 } }] });
    }) as unknown as typeof fetch;
    const r = await fetchAccountDailyMetrics("1784", "t", "2026-11-24", fetchFn);
    expect(r?.views).toBeNull();
    expect(r?.reach).toBe(7);
    expect(r?.shares).toBe(7);
    expect(fetchFn).toHaveBeenCalledTimes(1 + ACCOUNT_DAILY_METRICS.length);
  });

  it("tudo falhando → null (nada é gravado) e nunca lança", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("rede");
    }) as unknown as typeof fetch;
    expect(await fetchAccountDailyMetrics("1784", "t", "2026-11-24", fetchFn)).toBeNull();
  });
});
