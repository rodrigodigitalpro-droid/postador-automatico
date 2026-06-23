import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fetchToolLogo,
  sanitizeDomain,
  toolImageEnabled,
  fetchToolScreenshot,
  toolScreenshotEnabled,
} from "../tool-image-fetcher.js";

const ORIG = process.env.LOGO_DEV_TOKEN;
const ORIG_SHOT = process.env.TOOL_SCREENSHOT;
afterEach(() => {
  if (ORIG === undefined) delete process.env.LOGO_DEV_TOKEN;
  else process.env.LOGO_DEV_TOKEN = ORIG;
  if (ORIG_SHOT === undefined) delete process.env.TOOL_SCREENSHOT;
  else process.env.TOOL_SCREENSHOT = ORIG_SHOT;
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

describe("toolScreenshotEnabled / fetchToolScreenshot (Microlink)", () => {
  it("desligado por padrão; on só com TOOL_SCREENSHOT", () => {
    delete process.env.TOOL_SCREENSHOT;
    expect(toolScreenshotEnabled()).toBe(false);
    process.env.TOOL_SCREENSHOT = "on";
    expect(toolScreenshotEnabled()).toBe(true);
  });

  it("off → null sem tocar a rede", async () => {
    delete process.env.TOOL_SCREENSHOT;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchToolScreenshot("canva.com")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("on + success → Buffer do screenshot (2 fetches: API + imagem)", async () => {
    process.env.TOOL_SCREENSHOT = "on";
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (url: string) => {
        expect(url).toContain("api.microlink.io");
        expect(url).toContain(encodeURIComponent("https://canva.com"));
        return {
          ok: true,
          json: async () => ({
            status: "success",
            data: { screenshot: { url: "https://cdn/shot.png" } },
          }),
        } as unknown as Response;
      })
      .mockImplementationOnce(async () => ({
        ok: true,
        arrayBuffer: async () => png.buffer.slice(0),
      } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);

    const out = await fetchToolScreenshot("canva.com");
    expect(out).toBeInstanceOf(Buffer);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("vertical=true → viewport MOBILE na URL do Microlink (reel 9:16)", async () => {
    process.env.TOOL_SCREENSHOT = "on";
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("api.microlink.io")) {
        expect(url).toContain("viewport.isMobile=true");
        return {
          ok: true,
          json: async () => ({
            status: "success",
            data: { screenshot: { url: "https://cdn/s.png" } },
          }),
        } as unknown as Response;
      }
      return {
        ok: true,
        arrayBuffer: async () => Buffer.from([1, 2, 3]).buffer.slice(0),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchToolScreenshot("canva.com", { vertical: true });
    expect(out).toBeInstanceOf(Buffer);
  });

  it("on + microlink sem sucesso → null", async () => {
    process.env.TOOL_SCREENSHOT = "on";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ status: "fail" }),
      } as unknown as Response))
    );
    expect(await fetchToolScreenshot("canva.com")).toBeNull();
  });
});
