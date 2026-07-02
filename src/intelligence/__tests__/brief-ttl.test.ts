import { describe, it, expect, afterEach, vi } from "vitest";
// Import estático: garante que o (pesado) grafo de deps do market-intel já esteja
// transformado antes dos casos com resetModules (senão a 1ª import a frio
// estourava o timeout padrão de 5s do vitest).
import { BRIEF_TTL_MS as DEFAULT_TTL } from "../market-intel.js";

// AUD-F9 — TTL do brief diário (6h). BRIEF_TTL_MS é avaliado no LOAD do módulo
// (lê MARKET_INTEL_TTL_MIN uma vez), então reimportamos o módulo com resetModules
// pra exercitar o override por env.
describe("BRIEF_TTL_MS (AUD-F9 — janela de frescor de 6h)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("default = 6 horas em ms", () => {
    expect(DEFAULT_TTL).toBe(6 * 60 * 60 * 1000);
  });

  it("MARKET_INTEL_TTL_MIN (minutos) sobrescreve a janela", async () => {
    vi.stubEnv("MARKET_INTEL_TTL_MIN", "30");
    vi.resetModules();
    const { BRIEF_TTL_MS } = await import("../market-intel.js");
    expect(BRIEF_TTL_MS).toBe(30 * 60 * 1000);
  });

  it("valor inválido/zero no env cai no default de 6h", async () => {
    vi.stubEnv("MARKET_INTEL_TTL_MIN", "0");
    vi.resetModules();
    const { BRIEF_TTL_MS } = await import("../market-intel.js");
    expect(BRIEF_TTL_MS).toBe(6 * 60 * 60 * 1000);
  });
});
