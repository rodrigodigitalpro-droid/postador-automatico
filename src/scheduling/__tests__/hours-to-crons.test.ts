import { describe, it, expect } from "vitest";
import { hoursToCrons } from "../hours-to-crons.js";

describe("hoursToCrons", () => {
  it("converte HH:MM simples para cron expression", () => {
    expect(hoursToCrons(["08:00"])).toEqual(["0 8 * * *"]);
  });

  it("converte multiplos horarios", () => {
    expect(hoursToCrons(["08:00", "18:30"])).toEqual(["0 8 * * *", "30 18 * * *"]);
  });

  it("preserva minutos diferentes de zero", () => {
    expect(hoursToCrons(["14:45"])).toEqual(["45 14 * * *"]);
  });

  it("trata meia-noite corretamente", () => {
    expect(hoursToCrons(["00:00"])).toEqual(["0 0 * * *"]);
  });

  it("retorna array vazio para entrada vazia", () => {
    expect(hoursToCrons([])).toEqual([]);
  });
});
