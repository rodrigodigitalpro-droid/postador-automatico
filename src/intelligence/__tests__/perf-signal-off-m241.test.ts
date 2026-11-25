// src/intelligence/__tests__/perf-signal-off-m241.test.ts
//
// M-241 — o 4º fator do ranking (M-208) fica DESLIGADO por padrão.
//
// ── A MEDIÇÃO QUE DESLIGOU (25/11/2026, 195 reels publicados) ──────────────
// Construído só com a 1ª metade dos posts (até 08/09), o vocabulário dos
// vencedores não previu a 2ª metade: Spearman(bônus, alcance) = 0,01. Os reels
// que ganharam bônus tiveram alcance mediano MENOR (114, n=55) que os que não
// ganharam (131, n=43). Autor da fonte e tipo de conteúdo também não
// separaram vencedores de forma estável. O fator perseguia ruído desde 24/08.
import { describe, it, expect } from "vitest";
import { radarPerfSignalEnabled, RADAR_PERF_SIGNAL_ENV } from "../performance-signal.js";

describe("M-241 — sinal de desempenho do M-208 desligado por padrão", () => {
  it("sem env → desligado", () => {
    expect(radarPerfSignalEnabled({})).toBe(false);
    expect(radarPerfSignalEnabled({ [RADAR_PERF_SIGNAL_ENV]: "" })).toBe(false);
    expect(radarPerfSignalEnabled({ [RADAR_PERF_SIGNAL_ENV]: "off" })).toBe(false);
  });
  it("on / 1 / true religam (só com nova medição fora da amostra)", () => {
    expect(radarPerfSignalEnabled({ [RADAR_PERF_SIGNAL_ENV]: "on" })).toBe(true);
    expect(radarPerfSignalEnabled({ [RADAR_PERF_SIGNAL_ENV]: "1" })).toBe(true);
    expect(radarPerfSignalEnabled({ [RADAR_PERF_SIGNAL_ENV]: "TRUE" })).toBe(true);
  });
});
