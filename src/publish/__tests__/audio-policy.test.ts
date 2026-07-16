// M-140 — política de áudio por rede: cada plataforma recebe a variante que
// ela aceita (decisão do fundador: uma rede nunca degrada a outra).
import { describe, it, expect } from "vitest";
import {
  platformAllowsLibraryMusic,
  anyTargetWantsMusic,
  resolvePublishMediaUrl,
} from "../audio-policy.js";

describe("platformAllowsLibraryMusic", () => {
  it("youtube NÃO aceita música de biblioteca (Content ID)", () => {
    expect(platformAllowsLibraryMusic("youtube")).toBe(false);
  });

  it("instagram/threads/tiktok/linkedin aceitam", () => {
    for (const p of ["instagram", "threads", "tiktok", "linkedin"]) {
      expect(platformAllowsLibraryMusic(p)).toBe(true);
    }
  });

  it("rede desconhecida → aceita (só bloqueamos onde é comprovado)", () => {
    expect(platformAllowsLibraryMusic("kwai")).toBe(true);
  });
});

describe("anyTargetWantsMusic", () => {
  it("só youtube → false (nem busca trilha)", () => {
    expect(anyTargetWantsMusic(["youtube"])).toBe(false);
  });

  it("mix com youtube → true (a variante musical serve as outras)", () => {
    expect(anyTargetWantsMusic(["instagram", "youtube", "tiktok"])).toBe(true);
  });

  it("vazio → false", () => {
    expect(anyTargetWantsMusic([])).toBe(false);
  });
});

describe("resolvePublishMediaUrl", () => {
  const withMusic = "https://r2/reel-music.mp4";
  const clean = "https://r2/reel-clean.mp4";

  it("youtube recebe a variante SEM música quando existe", () => {
    expect(resolvePublishMediaUrl("youtube", withMusic, clean)).toBe(clean);
  });

  it("youtube cai na principal quando não há variante (post pré-M-140)", () => {
    expect(resolvePublishMediaUrl("youtube", withMusic, null)).toBe(withMusic);
    expect(resolvePublishMediaUrl("youtube", withMusic, undefined)).toBe(
      withMusic
    );
  });

  it("instagram/tiktok/threads recebem a principal (com música)", () => {
    for (const p of ["instagram", "tiktok", "threads"]) {
      expect(resolvePublishMediaUrl(p, withMusic, clean)).toBe(withMusic);
    }
  });

  it("null se propaga (post sem mídia)", () => {
    expect(resolvePublishMediaUrl("youtube", null, null)).toBe(null);
  });
});
