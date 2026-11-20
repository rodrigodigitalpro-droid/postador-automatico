import { describe, it, expect } from "vitest";
import {
  selectInsightsBatchPerAccount,
  type InsightsCandidate,
} from "../insights-selection.js";

// M-229 — seleção POR CONTA do lote do collect-insights.
const NOW = new Date("2026-11-19T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

interface Item extends InsightsCandidate {
  id: string;
}

function item(
  id: string,
  groupKey: string,
  publishedHoursAgo: number,
  collectedHoursAgo: number | null
): Item {
  return {
    id,
    groupKey,
    publishedAt: hoursAgo(publishedHoursAgo),
    metricsCollectedAt:
      collectedHoursAgo === null ? null : hoursAgo(collectedHoursAgo),
  };
}

const ids = (xs: Item[]) => xs.map((x) => x.id);

describe("selectInsightsBatchPerAccount (M-229)", () => {
  it("posts de até 72h entram sempre, mesmo acima da cota", () => {
    const items = [
      item("r1", "A", 1, 0),
      item("r2", "A", 30, 0),
      item("r3", "A", 71, 0),
      item("old", "A", 200, 100),
    ];
    const out = selectInsightsBatchPerAccount(items, {
      now: NOW,
      perAccountLimit: 2,
    });
    expect(ids(out)).toEqual(["r1", "r2", "r3"]);
  });

  it("restante da cota vai para a coleta mais antiga (nunca coletado primeiro)", () => {
    const items = [
      item("recent", "A", 5, 1),
      item("fresh", "A", 100, 2),
      item("stale", "A", 300, 50),
      item("never", "A", 400, null),
    ];
    const out = selectInsightsBatchPerAccount(items, {
      now: NOW,
      perAccountLimit: 3,
    });
    expect(ids(out)).toEqual(["recent", "never", "stale"]);
  });

  it("cota é POR CONTA: uma conta prolífica não monopoliza o lote", () => {
    const busy = Array.from({ length: 50 }, (_, i) =>
      item(`a${i}`, "A", 100 + i, i)
    );
    const quiet = [item("b1", "B", 200, 10), item("b2", "B", 300, 20)];
    const out = selectInsightsBatchPerAccount([...busy, ...quiet], {
      now: NOW,
      perAccountLimit: 5,
    });
    expect(out.filter((x) => x.groupKey === "A")).toHaveLength(5);
    expect(ids(out.filter((x) => x.groupKey === "B"))).toEqual(["b2", "b1"]);
  });

  it("empate na coleta desempata pelo mais recentemente publicado", () => {
    const items = [item("older", "A", 300, null), item("newer", "A", 100, null)];
    const out = selectInsightsBatchPerAccount(items, {
      now: NOW,
      perAccountLimit: 1,
    });
    expect(ids(out)).toEqual(["newer"]);
  });

  it("recentHours configurável e lista vazia", () => {
    expect(
      selectInsightsBatchPerAccount([], { now: NOW, perAccountLimit: 3 })
    ).toEqual([]);
    const out = selectInsightsBatchPerAccount(
      [item("x", "A", 30, 0), item("y", "A", 40, null)],
      { now: NOW, recentHours: 24, perAccountLimit: 1 }
    );
    expect(ids(out)).toEqual(["y"]);
  });
});
