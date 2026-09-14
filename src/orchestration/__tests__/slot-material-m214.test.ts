// src/orchestration/__tests__/slot-material-m214.test.ts
//
// M-214 — o piloto automático não agenda mais tweet-print (format 'image')
// sozinho: alcance 4-7 em 7/7 posts da vida (mediana 5 vs 145 do reel), e
// cada um gera 2 skips (Story + YouTube). Slot vazio > post morto (M-187).
import { describe, it, expect } from "vitest";
import {
  decideMaterialFormat,
  tweetPrintLaneEnabled,
  TWEET_PRINT_LANE_ENV,
} from "../slot-material.js";

const base = {
  materialFirst: true,
  comVideo: 0,
  reelsUsed: 0,
  maxReels: 3,
  xTextComFrase: 5,
  printsUsed: 0,
  allowed: ["reel", "image", "carousel"] as const,
  tweetPrintLane: false,
};

describe("M-214 — a lane tweet-print nasce desligada", () => {
  it("sem env → desligada; on/1/true religam", () => {
    expect(tweetPrintLaneEnabled({})).toBe(false);
    expect(tweetPrintLaneEnabled({ [TWEET_PRINT_LANE_ENV]: "off" })).toBe(false);
    expect(tweetPrintLaneEnabled({ [TWEET_PRINT_LANE_ENV]: "on" })).toBe(true);
    expect(tweetPrintLaneEnabled({ [TWEET_PRINT_LANE_ENV]: "1" })).toBe(true);
    expect(tweetPrintLaneEnabled({ [TWEET_PRINT_LANE_ENV]: "true" })).toBe(true);
  });

  it("o caso real: sem vídeo e com 5 x-text em estoque → NÃO agenda print (slot fica para o rodízio/vazio)", () => {
    expect(decideMaterialFormat(base)).toBeNull();
  });

  it("com a lane religada, o mesmo estoque vira print", () => {
    expect(decideMaterialFormat({ ...base, tweetPrintLane: true })).toBe("image");
  });
});

describe("M-214 — a regra do M-188 continua: material primeiro, vídeo antes", () => {
  it("há clipe e cabe reel → video, mesmo com a lane de print ligada", () => {
    expect(decideMaterialFormat({ ...base, comVideo: 2, tweetPrintLane: true })).toBe("video");
  });

  it("teto de reels do run atingido → não força vídeo", () => {
    expect(decideMaterialFormat({ ...base, comVideo: 5, reelsUsed: 3, maxReels: 3 })).toBeNull();
  });

  it("plano sem reel → vídeo não entra", () => {
    expect(
      decideMaterialFormat({ ...base, comVideo: 5, allowed: ["image", "carousel"] })
    ).toBeNull();
  });

  it("MATERIAL_FIRST desligado → o rodízio decide (null)", () => {
    expect(decideMaterialFormat({ ...base, materialFirst: false, comVideo: 5 })).toBeNull();
  });

  it("print só se ainda houver x-text além dos já usados no run", () => {
    expect(
      decideMaterialFormat({ ...base, tweetPrintLane: true, xTextComFrase: 1, printsUsed: 1 })
    ).toBeNull();
  });
});
