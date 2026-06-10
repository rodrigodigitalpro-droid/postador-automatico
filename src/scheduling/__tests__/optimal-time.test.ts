import { describe, it, expect } from "vitest";
import {
  pickOptimalPublishTime,
  windowsForNiche,
} from "../optimal-time.js";

// Random fixo no centro (0.5 → jitter 0) para asserts determinísticos.
const noJitter = () => 0.5;

describe("windowsForNiche", () => {
  it("mapeia emagrecimento para janelas de saúde", () => {
    expect(windowsForNiche("emagrecimento e chás naturais")).toEqual([
      12.5, 20.0,
    ]);
  });

  it("é case-insensitive e usa default para nicho desconhecido", () => {
    expect(windowsForNiche("XYZ")).toEqual([12.0, 19.5]);
  });
});

describe("pickOptimalPublishTime", () => {
  it("autopilot às 09:00 UTC (06:00 BRT) → agenda para 12:30 BRT (15:30 UTC) do MESMO dia", () => {
    const now = new Date("2026-06-10T09:00:00Z");
    const t = pickOptimalPublishTime("emagrecimento", now, noJitter);
    expect(t.toISOString()).toBe("2026-06-10T15:30:00.000Z");
  });

  it("após a 1ª janela do dia → escolhe a próxima (20:00 BRT = 23:00 UTC)", () => {
    const now = new Date("2026-06-10T16:00:00Z"); // 13:00 BRT — 12:30 já passou
    const t = pickOptimalPublishTime("saude", now, noJitter);
    expect(t.toISOString()).toBe("2026-06-10T23:00:00.000Z");
  });

  it("todas as janelas de hoje passaram → primeira janela de AMANHÃ", () => {
    const now = new Date("2026-06-10T23:30:00Z"); // 20:30 BRT
    const t = pickOptimalPublishTime("saude", now, noJitter);
    expect(t.toISOString()).toBe("2026-06-11T15:30:00.000Z");
  });

  it("respeita a margem mínima de produção (janela a <45min é pulada)", () => {
    // 15:00 UTC = 12:00 BRT; janela 12:30 BRT está a 30min < 45min de margem.
    const now = new Date("2026-06-10T15:00:00Z");
    const t = pickOptimalPublishTime("emagrecimento", now, noJitter);
    expect(t.toISOString()).toBe("2026-06-10T23:00:00.000Z"); // pula p/ 20:00 BRT
  });

  it("jitter desloca mas nunca antes da margem mínima", () => {
    const now = new Date("2026-06-10T09:00:00Z");
    // random()=0 → jitter -12min
    const t = pickOptimalPublishTime("emagrecimento", now, () => 0);
    expect(t.toISOString()).toBe("2026-06-10T15:18:00.000Z");
    expect(t.getTime()).toBeGreaterThan(now.getTime() + 45 * 60 * 1000);
  });

  it("resultado é sempre no futuro em relação a now", () => {
    const samples = [
      "2026-06-10T00:00:00Z",
      "2026-06-10T11:59:00Z",
      "2026-06-10T22:00:00Z",
    ];
    for (const s of samples) {
      const now = new Date(s);
      const t = pickOptimalPublishTime("fitness", now);
      expect(t.getTime()).toBeGreaterThan(now.getTime());
    }
  });
});
