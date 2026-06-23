import { describe, it, expect } from "vitest";
import {
  parseTargetPlatforms,
  platformSupportsFormat,
  isPlatform,
  SUPPORTED_PLATFORMS,
} from "./platforms.js";
import { fitThreadsText } from "./threads-client.js";
import { buildShortTitle } from "./youtube-client.js";

describe("parseTargetPlatforms", () => {
  it("null/undefined → default instagram (compat. retroativa)", () => {
    expect(parseTargetPlatforms(null)).toEqual(["instagram"]);
    expect(parseTargetPlatforms(undefined)).toEqual(["instagram"]);
  });

  it("parseia array válido preservando ordem e deduplicando", () => {
    expect(
      parseTargetPlatforms('["threads","instagram","threads","youtube"]')
    ).toEqual(["threads", "instagram", "youtube"]);
  });

  it("descarta valores desconhecidos; vazio → instagram", () => {
    expect(parseTargetPlatforms('["orkut","msn"]')).toEqual(["instagram"]);
    expect(parseTargetPlatforms("[]")).toEqual(["instagram"]);
  });

  it("JSON inválido → instagram", () => {
    expect(parseTargetPlatforms("not-json")).toEqual(["instagram"]);
  });
});

describe("platformSupportsFormat", () => {
  it("youtube/tiktok/kwai só aceitam reel", () => {
    for (const p of ["youtube", "tiktok", "kwai"] as const) {
      expect(platformSupportsFormat(p, "reel")).toBe(true);
      expect(platformSupportsFormat(p, "carousel")).toBe(false);
      expect(platformSupportsFormat(p, "image")).toBe(false);
    }
  });

  it("instagram e threads aceitam os 3 formatos", () => {
    for (const p of ["instagram", "threads"] as const) {
      for (const f of ["image", "carousel", "reel"]) {
        expect(platformSupportsFormat(p, f)).toBe(true);
      }
    }
  });

  it("linkedin aceita image/carousel, não reel", () => {
    expect(platformSupportsFormat("linkedin", "carousel")).toBe(true);
    expect(platformSupportsFormat("linkedin", "reel")).toBe(false);
  });

  it("'text' (post de texto puro) só no Threads; demais redes pulam", () => {
    expect(platformSupportsFormat("threads", "text")).toBe(true);
    for (const p of ["instagram", "youtube", "tiktok", "linkedin", "kwai"] as const) {
      expect(platformSupportsFormat(p, "text")).toBe(false);
    }
  });
});

describe("isPlatform", () => {
  it("reconhece todas as suportadas e rejeita o resto", () => {
    for (const p of SUPPORTED_PLATFORMS) expect(isPlatform(p)).toBe(true);
    expect(isPlatform("orkut")).toBe(false);
  });
});

describe("fitThreadsText", () => {
  it("texto curto passa intacto", () => {
    expect(fitThreadsText("olá mundo")).toBe("olá mundo");
  });

  it("trunca em 500 com reticências sem cortar palavra no meio", () => {
    const long = "palavra ".repeat(100); // 800 chars
    const out = fitThreadsText(long);
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/palavr…$/); // não corta no meio da palavra
  });
});

describe("buildShortTitle", () => {
  it("usa a 1ª linha não-vazia + #Shorts", () => {
    expect(buildShortTitle("Hook forte aqui\n\nresto da legenda")).toBe(
      "Hook forte aqui #Shorts"
    );
  });

  it("trunca títulos longos e ainda anexa #Shorts", () => {
    const t = buildShortTitle("a".repeat(200));
    expect(t.endsWith("#Shorts")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(95);
  });

  it("caption nula → título default", () => {
    expect(buildShortTitle(null)).toBe("Novo vídeo #Shorts");
  });
});
