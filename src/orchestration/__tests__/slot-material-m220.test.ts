// src/orchestration/__tests__/slot-material-m220.test.ts
//
// M-220 — não gerar com LLM o que não será produzido. O dispatcher e o
// enqueue-content perguntam ANTES do generate-content se o formato forçado vai
// morrer em 'none' (M-187); o caso real é o slot sem material do radar que o
// rodízio mandava para imagem/carrossel do zero — o post inteiro era gerado e
// descartado no produce-media.
import { describe, it, expect } from "vitest";
import {
  decideMaterialFormat,
  pregenBlockedReason,
  PREGEN_PRODUCIBLE_CHECK_ENV,
} from "../slot-material.js";
import { generatedFormatBlockedReason } from "../produce-media.js";

describe("M-220 — checagem pré-geração do slot", () => {
  it("o caso real: x-text em estoque, lane tweet-print desligada → slot cai no rodízio e 'image' não gera", () => {
    const material = decideMaterialFormat({
      materialFirst: true,
      comVideo: 0,
      reelsUsed: 0,
      maxReels: 3,
      xTextComFrase: 5,
      printsUsed: 0,
      allowed: ["reel", "image", "carousel"],
      tweetPrintLane: false,
    });
    expect(material).toBeNull();
    expect(pregenBlockedReason("image", {})).toBe(generatedFormatBlockedReason("image", {}));
    expect(pregenBlockedReason("image", {})).toMatch(/M-187/);
  });

  it("carrossel do zero desligado (default) → não gera; CAROUSEL_GENERATED=on → gera", () => {
    expect(pregenBlockedReason("carousel", {})).toMatch(/carrossel/);
    expect(pregenBlockedReason("carousel", { CAROUSEL_GENERATED: "on" })).toBeNull();
  });

  it("reel e formato livre seguem gerando (o 'none' do reel só se sabe tentando)", () => {
    expect(pregenBlockedReason("video", {})).toBeNull();
    expect(pregenBlockedReason(undefined, {})).toBeNull();
  });

  it("PREGEN_PRODUCIBLE_CHECK=off/0/false desliga a checagem; on ou ausente mantém", () => {
    for (const v of ["off", "0", "false", "OFF"]) {
      expect(pregenBlockedReason("image", { [PREGEN_PRODUCIBLE_CHECK_ENV]: v })).toBeNull();
    }
    expect(pregenBlockedReason("image", { [PREGEN_PRODUCIBLE_CHECK_ENV]: "on" })).not.toBeNull();
    expect(pregenBlockedReason("image", {})).not.toBeNull();
  });
});
