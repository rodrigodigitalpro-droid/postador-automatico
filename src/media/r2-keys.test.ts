import { describe, it, expect } from "vitest";
import { makeR2Key } from "./r2-keys.js";

describe("makeR2Key", () => {
  it("retorna string no formato clientId/YYYY-MM-DD/uuid.ext", () => {
    const key = makeR2Key("rodrigo", "png");
    const parts = key.split("/");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("rodrigo");
    expect(parts[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parts[2]).toMatch(/^[a-f0-9]{32}\.png$/);
  });

  it("uuid sem hífens", () => {
    const key = makeR2Key("cliente", "mp4");
    const uuidPart = key.split("/")[2].replace(".mp4", "");
    expect(uuidPart).not.toContain("-");
    expect(uuidPart).toHaveLength(32);
  });

  it("data no formato YYYY-MM-DD corresponde a hoje (UTC)", () => {
    const key = makeR2Key("test", "png");
    const datePart = key.split("/")[1];
    const expectedDate = new Date().toISOString().slice(0, 10);
    expect(datePart).toBe(expectedDate);
  });

  it("extensão .png para imagens", () => {
    const key = makeR2Key("client", "png");
    expect(key).toMatch(/\.png$/);
  });

  it("extensão .mp4 para vídeos", () => {
    const key = makeR2Key("client", "mp4");
    expect(key).toMatch(/\.mp4$/);
  });

  it("gera keys únicas em chamadas consecutivas", () => {
    const key1 = makeR2Key("client", "png");
    const key2 = makeR2Key("client", "png");
    expect(key1).not.toBe(key2);
  });
});
