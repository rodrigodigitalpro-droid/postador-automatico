import { describe, it, expect } from "vitest";
import {
  transcriptBySentences,
  buildTalkingHeadPlanPrompt,
} from "../gemini-client.js";

const words = [
  { word: "Pare", start: 0, end: 0.5 },
  { word: "de", start: 0.5, end: 0.7 },
  { word: "perder", start: 0.7, end: 1.1 },
  { word: "tempo.", start: 1.1, end: 1.6 },
  { word: "Use", start: 2, end: 2.3 },
  { word: "o", start: 2.3, end: 2.4 },
  { word: "Canva", start: 2.4, end: 3 },
  { word: "Magic.", start: 3, end: 3.6 },
];

describe("transcriptBySentences", () => {
  it("agrupa por pontuação terminal com timestamps", () => {
    const t = transcriptBySentences(words);
    expect(t).toContain("[0.0-1.6] Pare de perder tempo.");
    expect(t).toContain("Canva Magic.");
  });
});

describe("buildTalkingHeadPlanPrompt", () => {
  it("traz as regras (face-direct hook/CTA, broll explicação) + duração + transcrição", () => {
    const p = buildTalkingHeadPlanPrompt(words, 16).toLowerCase();
    expect(p).toContain("face-direct");
    expect(p).toContain("broll");
    expect(p).toContain("brollquery");
    expect(p).toContain("hook");
    expect(p).toContain("16.0");
    expect(p).toContain("pare de perder tempo");
  });
});
