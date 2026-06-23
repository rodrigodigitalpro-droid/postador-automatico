import { describe, it, expect } from "vitest";
import { resolveThreadsTextIntervalHours } from "../threads-text-cadence.js";

describe("resolveThreadsTextIntervalHours", () => {
  it("coluna do painel (>0) manda sobre o env", () => {
    expect(resolveThreadsTextIntervalHours(2, 6)).toBe(2);
    expect(resolveThreadsTextIntervalHours(1, 0)).toBe(1);
  });

  it("coluna 0/null/undefined → cai pro fallback do env", () => {
    expect(resolveThreadsTextIntervalHours(0, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(null, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(undefined, 4)).toBe(4);
  });

  it("ambos desligados (<=0/ausentes) → 0", () => {
    expect(resolveThreadsTextIntervalHours(0, 0)).toBe(0);
    expect(resolveThreadsTextIntervalHours(null, null)).toBe(0);
    expect(resolveThreadsTextIntervalHours(undefined, undefined)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-1, -5)).toBe(0);
  });

  it("valores inválidos (NaN) tratados como desligados", () => {
    expect(resolveThreadsTextIntervalHours(Number.NaN, 6)).toBe(6);
    expect(resolveThreadsTextIntervalHours(Number.NaN, Number.NaN)).toBe(0);
    expect(resolveThreadsTextIntervalHours(3, Number.NaN)).toBe(3);
  });

  it("coluna negativa ignora a coluna mas ainda usa o env positivo", () => {
    expect(resolveThreadsTextIntervalHours(-2, 12)).toBe(12);
  });
});
