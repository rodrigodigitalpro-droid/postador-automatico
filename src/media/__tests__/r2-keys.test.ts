import { describe, it, expect } from "vitest";
import { makeR2Key } from "../r2-keys.js";

describe("makeR2Key", () => {
  it("deve gerar key no formato clientId/YYYY-MM-DD/uuid32.ext", () => {
    const key = makeR2Key("rodrigo", "png");
    const parts = key.split("/");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("rodrigo");
    // Verificar formato de data YYYY-MM-DD
    expect(parts[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Verificar uuid sem hífens (32 chars hex) + extensão
    expect(parts[2]).toMatch(/^[a-f0-9]{32}\.png$/);
  });

  it("deve gerar keys únicas entre chamadas", () => {
    const key1 = makeR2Key("test", "mp4");
    const key2 = makeR2Key("test", "mp4");
    expect(key1).not.toBe(key2);
  });

  it("deve suportar extensão mp4", () => {
    const key = makeR2Key("client", "mp4");
    expect(key).toMatch(/\.mp4$/);
  });

  it("deve incluir clientId correto no início da key", () => {
    const key = makeR2Key("meu-cliente", "png");
    expect(key.startsWith("meu-cliente/")).toBe(true);
  });

  it("uuid não deve conter hífens", () => {
    const key = makeR2Key("test", "png");
    const uuidPart = key.split("/")[2].replace(".png", "");
    expect(uuidPart).not.toContain("-");
    expect(uuidPart).toHaveLength(32);
  });

  it("data deve corresponder ao dia atual (UTC)", () => {
    const key = makeR2Key("test", "png");
    const datePart = key.split("/")[1];
    const today = new Date().toISOString().slice(0, 10);
    expect(datePart).toBe(today);
  });
});
