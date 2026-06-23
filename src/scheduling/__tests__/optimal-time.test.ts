import { describe, it, expect } from "vitest";
import { windowsForNiche } from "../optimal-time.js";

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
