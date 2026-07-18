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
  it("youtube/kwai só aceitam reel", () => {
    for (const p of ["youtube", "kwai"] as const) {
      expect(platformSupportsFormat(p, "reel")).toBe(true);
      expect(platformSupportsFormat(p, "carousel")).toBe(false);
      expect(platformSupportsFormat(p, "image")).toBe(false);
    }
  });

  // M-156 — TikTok aceita fotos também (Photo Mode via Zernio).
  it("tiktok aceita reel, image e carousel (Photo Mode)", () => {
    expect(platformSupportsFormat("tiktok", "reel")).toBe(true);
    expect(platformSupportsFormat("tiktok", "image")).toBe(true);
    expect(platformSupportsFormat("tiktok", "carousel")).toBe(true);
    expect(platformSupportsFormat("tiktok", "text")).toBe(false);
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

// ── M-139 — conformidade YouTube: sanitize, corte por bytes, detecção de bloqueio ──
import {
  sanitizeYouTubeText,
  buildShortDescription,
  parseYouTubeBlockage,
} from "./youtube-client.js";

describe("sanitizeYouTubeText / buildShortDescription (M-139)", () => {
  it("remove '<' e '>' (a API rejeita com invalidTitle/invalidDescription)", () => {
    expect(sanitizeYouTubeText("IA <nova> é > que tudo")).toBe(
      "IA 'nova' é ' que tudo"
    );
    expect(buildShortTitle("<Gemini 3> chegou")).toBe("'Gemini 3' chegou #Shorts");
  });

  it("descrição corta por BYTES (acentos/emoji contam 2-4 bytes), nunca por chars", () => {
    // 2500 chars de 'ç' = 5000 bytes em UTF-8 — o slice antigo por chars deixava passar.
    const heavy = "ç".repeat(2500);
    const out = buildShortDescription(heavy);
    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(4900);
    expect(out.endsWith("\n\n#Shorts")).toBe(true);
  });

  it("descrição curta passa intacta com o sufixo #Shorts", () => {
    expect(buildShortDescription("legenda curta")).toBe(
      "legenda curta\n\n#Shorts"
    );
  });
});

describe("parseYouTubeBlockage (M-139 — caso real dos 2 Shorts bloqueados)", () => {
  it("uploadStatus=rejected → bloqueado com o motivo", () => {
    const s = parseYouTubeBlockage({
      id: "abc",
      status: { uploadStatus: "rejected", rejectionReason: "claim" },
    });
    expect(s.blocked).toBe(true);
    expect(s.reason).toContain("claim");
  });

  it("regionRestriction.allowed = [] → bloqueado no mundo todo (Content ID)", () => {
    const s = parseYouTubeBlockage({
      id: "abc",
      status: { uploadStatus: "processed" },
      contentDetails: { regionRestriction: { allowed: [] } },
    });
    expect(s.blocked).toBe(true);
    expect(s.reason).toContain("todos os países");
  });

  it("regionRestriction.blocked cobrindo ~o mundo → bloqueado", () => {
    const blocked = Array.from({ length: 249 }, (_, i) => `C${i}`);
    const s = parseYouTubeBlockage({
      id: "abc",
      contentDetails: { regionRestriction: { blocked } },
    });
    expect(s.blocked).toBe(true);
  });

  it("vídeo saudável (sem restrição) → não bloqueado", () => {
    expect(
      parseYouTubeBlockage({ id: "ok", status: { uploadStatus: "processed" } })
        .blocked
    ).toBe(false);
    // bloqueio regional PONTUAL (ex.: 2 países) não é bloqueio mundial
    expect(
      parseYouTubeBlockage({
        id: "ok",
        contentDetails: { regionRestriction: { blocked: ["DE", "FR"] } },
      }).blocked
    ).toBe(false);
  });
});
