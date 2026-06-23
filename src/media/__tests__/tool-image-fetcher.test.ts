import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fetchToolLogo,
  sanitizeDomain,
  toolImageEnabled,
} from "../tool-image-fetcher.js";

const ORIG = process.env.LOGO_DEV_TOKEN;
afterEach(() => {
  if (ORIG === undefined) delete process.env.LOGO_DEV_TOKEN;
  else process.env.LOGO_DEV_TOKEN = ORIG;
  vi.restoreAllMocks();
});

describe("sanitizeDomain", () => {
  it("normaliza URL completa para domínio nu", () => {
    expect(sanitizeDomain("https://www.Canva.com/br/magic")).toBe("canva.com");
  });
  it("aceita domínio já limpo e subdomínios", () => {
    expect(sanitizeDomain("canva.com")).toBe("canva.com");
    expect(sanitizeDomain("app.notion.so")).toBe("app.notion.so");
  });
  it("rejeita o que não parece domínio", () => {
    expect(sanitizeDomain("canva")).toBeNull(); // sem TLD
    expect(sanitizeDomain("um nome qualquer")).toBeNull();
    expect(sanitizeDomain("")).toBeNull();
    expect(sanitizeDomain(null)).toBeNull();
  });
});

describe("toolImageEnabled", () => {
  it("true só com LOGO_DEV_TOKEN setado", () => {
    process.env.LOGO_DEV_TOKEN = "pk_test";
    expect(toolImageEnabled()).toBe(true);
    delete process.env.LOGO_DEV_TOKEN;
    expect(toolImageEnabled()).toBe(false);
  });
});

describe("fetchToolLogo", () => {
  beforeEach(() => {
    process.env.LOGO_DEV_TOKEN = "pk_test";
  });

  it("sem token → null (não chama a rede)", async () => {
    delete process.env.LOGO_DEV_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchToolLogo("canva.com")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("domínio inválido → null (não chama a rede)", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchToolLogo("não-é-domínio")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("200 → Buffer do logo; URL inclui domínio, token e fallback=404", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("img.logo.dev/canva.com");
      expect(url).toContain("token=pk_test");
      expect(url).toContain("fallback=404");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => png.buffer.slice(0),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchToolLogo("https://canva.com");
    expect(out).toBeInstanceOf(Buffer);
    expect(out!.length).toBeGreaterThan(0);
  });

  it("404 (marca desconhecida) → null (fallback gracioso)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404 }) as Response)
    );
    expect(await fetchToolLogo("marcainexistente123.com")).toBeNull();
  });

  it("erro de rede → null (nunca lança)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      })
    );
    expect(await fetchToolLogo("canva.com")).toBeNull();
  });
});
