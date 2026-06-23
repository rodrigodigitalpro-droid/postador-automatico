import { describe, it, expect } from "vitest";
import {
  detectSilences,
  totalRemoved,
  remapTime,
  remapWordsAfterSilenceCut,
  keptSegments,
} from "../silence-cut.js";

const words = [
  { word: "a", start: 0, end: 0.5 },
  { word: "b", start: 2.0, end: 2.5 }, // pausa a->b = 1.5s (corta)
  { word: "c", start: 2.7, end: 3.2 }, // pausa b->c = 0.2s (mantém)
];

describe("detectSilences", () => {
  it("corta pausa > minGap com respiro nas bordas; ignora pausa curta", () => {
    const gaps = detectSilences(words); // min 0.6, pad 0.15
    expect(gaps).toEqual([{ start: 0.65, end: 1.85 }]);
  });
  it("nenhuma pausa longa → []", () => {
    expect(
      detectSilences([
        { start: 0, end: 1 },
        { start: 1.2, end: 2 },
      ])
    ).toEqual([]);
  });
});

describe("totalRemoved", () => {
  it("soma os buracos", () => {
    expect(totalRemoved([{ start: 0.65, end: 1.85 }])).toBe(1.2);
  });
});

describe("remapTime", () => {
  const removed = [{ start: 0.65, end: 1.85 }]; // 1.2s
  it("antes do buraco: inalterado", () => {
    expect(remapTime(0.5, removed)).toBe(0.5);
  });
  it("depois do buraco: desloca pelo total removido antes dele", () => {
    expect(remapTime(2.0, removed)).toBe(0.8);
    expect(remapTime(3.2, removed)).toBe(2.0);
  });
  it("dentro do buraco: colapsa pra borda esquerda", () => {
    expect(remapTime(1.0, removed)).toBe(0.65);
  });
});

describe("remapWordsAfterSilenceCut", () => {
  it("encurta a timeline preservando a ordem + os campos", () => {
    const removed = detectSilences(words);
    const out = remapWordsAfterSilenceCut(words, removed);
    expect(out[0]).toEqual({ word: "a", start: 0, end: 0.5 });
    expect(out[1]).toEqual({ word: "b", start: 0.8, end: 1.3 });
    expect(out[2]).toEqual({ word: "c", start: 1.5, end: 2.0 });
  });
});

describe("keptSegments", () => {
  it("complemento dos buracos em [0,duration]", () => {
    expect(keptSegments([{ start: 0.65, end: 1.85 }], 3.2)).toEqual([
      { start: 0, end: 0.65 },
      { start: 1.85, end: 3.2 },
    ]);
  });
  it("sem buracos → o clipe inteiro", () => {
    expect(keptSegments([], 5)).toEqual([{ start: 0, end: 5 }]);
  });
});
