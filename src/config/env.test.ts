import { describe, it, expect, afterEach, vi } from "vitest";
import { envFlag, envInt, envEnum } from "./env.js";

const KEY = "AUD_F8_TEST_ENV";

afterEach(() => {
  delete process.env[KEY];
  vi.restoreAllMocks();
});

describe("envFlag", () => {
  it("ausente → default (sem warn)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(envFlag(KEY, true)).toBe(true);
    expect(envFlag(KEY, false)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("aceita on/off/1/0/true/false (case-insensitive)", () => {
    for (const v of ["on", "1", "true", "TRUE", "On"]) {
      process.env[KEY] = v;
      expect(envFlag(KEY, false)).toBe(true);
    }
    for (const v of ["off", "0", "false", "OFF", "Off"]) {
      process.env[KEY] = v;
      expect(envFlag(KEY, true)).toBe(false);
    }
  });

  it("valor não reconhecido → warn + default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[KEY] = "yes";
    expect(envFlag(KEY, true)).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`valor inesperado em ${KEY}=yes`)
    );
  });
});

describe("envInt", () => {
  it("ausente → default (sem warn)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(envInt(KEY, 3)).toBe(3);
    expect(warn).not.toHaveBeenCalled();
  });

  it("inteiro válido é lido e truncado", () => {
    process.env[KEY] = "12";
    expect(envInt(KEY, 3)).toBe(12);
    process.env[KEY] = "5.9";
    expect(envInt(KEY, 3)).toBe(5);
    process.env[KEY] = "0";
    expect(envInt(KEY, 3)).toBe(0);
  });

  it("NaN → warn + default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[KEY] = "low";
    expect(envInt(KEY, 7)).toBe(7);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`valor inesperado em ${KEY}=low`)
    );
  });

  it("negativo → warn + default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[KEY] = "-4";
    expect(envInt(KEY, 2)).toBe(2);
    expect(warn).toHaveBeenCalled();
  });

  it("abaixo do min → warn + default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[KEY] = "0";
    expect(envInt(KEY, 1, { min: 1 })).toBe(1);
    expect(warn).toHaveBeenCalled();
  });
});

describe("envEnum", () => {
  const allowed = ["manual", "gate", "auto"] as const;

  it("ausente → default (sem warn)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(envEnum(KEY, allowed, "manual")).toBe("manual");
    expect(warn).not.toHaveBeenCalled();
  });

  it("valor válido é lido", () => {
    process.env[KEY] = "auto";
    expect(envEnum(KEY, allowed, "manual")).toBe("auto");
  });

  it("valor fora do conjunto → warn + default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[KEY] = "supervised";
    expect(envEnum(KEY, allowed, "manual")).toBe("manual");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`valor inesperado em ${KEY}=supervised`)
    );
  });
});
