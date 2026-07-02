import { describe, it, expect, afterEach, vi } from "vitest";
import { parseAutoPublishMode } from "./auto-publish-mode.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseAutoPublishMode", () => {
  it("null/undefined → 'manual' (sem warn)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseAutoPublishMode(null)).toBe("manual");
    expect(parseAutoPublishMode(undefined)).toBe("manual");
    expect(warn).not.toHaveBeenCalled();
  });

  it("valores válidos passam intactos", () => {
    expect(parseAutoPublishMode("manual")).toBe("manual");
    expect(parseAutoPublishMode("gate")).toBe("gate");
    expect(parseAutoPublishMode("auto")).toBe("auto");
  });

  it("valor desconhecido → warn + 'manual'", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseAutoPublishMode("supervised")).toBe("manual");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("auto_publish_mode=supervised")
    );
  });

  it("string vazia → warn + 'manual' (não é um modo válido)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseAutoPublishMode("")).toBe("manual");
    expect(warn).toHaveBeenCalled();
  });
});
