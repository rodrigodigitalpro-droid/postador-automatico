import { describe, it, expect, vi } from "vitest";

// AUD-F9 — testa o breakdown POR TASK do watchdog. O módulo watchdog.ts importa
// o SDK do Trigger, o client do banco e o resend no topo; mockamos os três só
// pra o import não estourar (DATABASE_URL ausente / SDK). Testamos apenas as
// funções PURAS exportadas (breakdownByTask / formatBreakdown).
vi.mock("@trigger.dev/sdk", () => ({
  schedules: { task: (config: unknown) => config },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  runs: { list: vi.fn() },
}));

vi.mock("../../db/client.js", () => ({ db: {} }));

vi.mock("../../notifications/resend.js", () => ({
  sendEmail: vi.fn(),
  EMAIL_FROM: "test@example.com",
}));

// 3 níveis: __tests__ → notifications → src → raiz → trigger
import { breakdownByTask, formatBreakdown } from "../../../trigger/watchdog.js";

describe("watchdog — breakdown por task (AUD-F9)", () => {
  it("agrupa e conta as falhas por taskIdentifier", () => {
    const failures = [
      { task: "generate-content" },
      { task: "publish-approved" },
      { task: "generate-content" },
      { task: "generate-content" },
      { task: "publish-approved" },
    ];
    expect(breakdownByTask(failures)).toEqual([
      { task: "generate-content", count: 3 },
      { task: "publish-approved", count: 2 },
    ]);
  });

  it("ordena por contagem desc e, no empate, por nome (saída estável)", () => {
    const failures = [
      { task: "beta" },
      { task: "alpha" },
      { task: "beta" },
      { task: "alpha" },
      { task: "carol" },
    ];
    // beta(2) e alpha(2) empatam → alpha antes de beta; carol(1) por último.
    expect(breakdownByTask(failures)).toEqual([
      { task: "alpha", count: 2 },
      { task: "beta", count: 2 },
      { task: "carol", count: 1 },
    ]);
  });

  it("lista vazia → array vazio", () => {
    expect(breakdownByTask([])).toEqual([]);
  });

  it("formatBreakdown produz a linha de texto esperada", () => {
    const failures = [
      { task: "generate-content" },
      { task: "generate-content" },
      { task: "generate-content" },
      { task: "generate-content" },
      { task: "publish-approved" },
    ];
    expect(formatBreakdown(failures)).toBe("generate-content: 4, publish-approved: 1");
  });

  it("formatBreakdown de lista vazia → string vazia", () => {
    expect(formatBreakdown([])).toBe("");
  });
});
