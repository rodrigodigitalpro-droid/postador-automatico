import { describe, it, expect, vi, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import {
  fetchInstagramProfile,
  downloadAvatarToTemp,
} from "./instagram-profile.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(impl: () => unknown) {
  vi.stubGlobal("fetch", vi.fn(impl) as unknown as typeof fetch);
}

describe("fetchInstagramProfile", () => {
  it("retorna nome/username/foto em sucesso", async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => ({
        name: "Seu Negócio com IA",
        username: "seunegocio.ia",
        profile_picture_url: "https://cdn.example.com/avatar.jpg",
      }),
    }));

    const p = await fetchInstagramProfile("ig-123", "tok");
    expect(p).toEqual({
      name: "Seu Negócio com IA",
      username: "seunegocio.ia",
      profilePictureUrl: "https://cdn.example.com/avatar.jpg",
    });
  });

  it("retorna null quando a API responde com error", async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ error: { code: 190, message: "token inválido" } }),
    }));
    expect(await fetchInstagramProfile("ig-123", "tok")).toBeNull();
  });

  it("retorna null em HTTP não-ok", async () => {
    mockFetch(async () => ({ ok: false, json: async () => ({}) }));
    expect(await fetchInstagramProfile("ig-123", "tok")).toBeNull();
  });

  it("retorna null quando o fetch lança (rede/timeout)", async () => {
    mockFetch(async () => {
      throw new Error("network down");
    });
    expect(await fetchInstagramProfile("ig-123", "tok")).toBeNull();
  });
});

describe("downloadAvatarToTemp", () => {
  const headers = (len: number | null) => ({
    get: (k: string) =>
      k.toLowerCase() === "content-length" && len !== null ? String(len) : null,
  });

  it("baixa e retorna o caminho do arquivo em sucesso", async () => {
    const data = new Uint8Array([1, 2, 3, 4]);
    mockFetch(async () => ({
      ok: true,
      headers: headers(data.length),
      arrayBuffer: async () => data.buffer,
    }));

    const p = await downloadAvatarToTemp("https://cdn.example.com/a.jpg");
    expect(p).toBeTruthy();
    expect(existsSync(p!)).toBe(true);
    if (p) await unlink(p).catch(() => {});
  });

  it("retorna undefined em HTTP não-ok", async () => {
    mockFetch(async () => ({
      ok: false,
      headers: headers(null),
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(await downloadAvatarToTemp("https://cdn.example.com/a.jpg")).toBeUndefined();
  });

  it("retorna undefined em corpo vazio", async () => {
    mockFetch(async () => ({
      ok: true,
      headers: headers(0),
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(await downloadAvatarToTemp("https://cdn.example.com/a.jpg")).toBeUndefined();
  });

  it("retorna undefined quando o fetch lança", async () => {
    mockFetch(async () => {
      throw new Error("network down");
    });
    expect(await downloadAvatarToTemp("https://cdn.example.com/a.jpg")).toBeUndefined();
  });

  it("rejeita payload acima do teto (content-length declarado)", async () => {
    mockFetch(async () => ({
      ok: true,
      headers: headers(20 * 1024 * 1024),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }));
    expect(await downloadAvatarToTemp("https://cdn.example.com/big.jpg")).toBeUndefined();
  });
});
