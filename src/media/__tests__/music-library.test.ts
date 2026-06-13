import { describe, it, expect } from "vitest";
import {
  MUSIC_MOODS,
  normalizeMood,
  selectTrackKey,
} from "../music-library.js";

describe("normalizeMood", () => {
  it("aceita match exato (qualquer caixa)", () => {
    expect(normalizeMood("dark")).toBe("dark");
    expect(normalizeMood("ENERGETIC")).toBe("energetic");
    expect(normalizeMood("  Chill  ")).toBe("chill");
  });

  it("aceita match por substring (descrição da IA)", () => {
    expect(normalizeMood("dark phonk aggressive")).toBe("dark");
    expect(normalizeMood("uplifting summer pop")).toBe("uplifting");
  });

  it("retorna null para mood irreconhecível ou vazio", () => {
    expect(normalizeMood("sertanejo")).toBeNull();
    expect(normalizeMood("")).toBeNull();
    expect(normalizeMood(null)).toBeNull();
    expect(normalizeMood(undefined)).toBeNull();
  });

  it("todos os moods da biblioteca se normalizam para si mesmos", () => {
    for (const mood of MUSIC_MOODS) {
      expect(normalizeMood(mood)).toBe(mood);
    }
  });
});

describe("selectTrackKey", () => {
  const KEYS = [
    "music/dark/track-a.mp3",
    "music/dark/track-b.mp3",
    "music/dark/leiame.txt", // não-áudio: nunca selecionado
  ];

  it("seleciona apenas arquivos de áudio", () => {
    for (let i = 0; i < 20; i++) {
      const key = selectTrackKey(KEYS, new Set());
      expect(key).toMatch(/\.mp3$/);
    }
  });

  it("prefere faixas fora da janela anti-repetição", () => {
    const used = new Set(["music/dark/track-a.mp3"]);
    for (let i = 0; i < 20; i++) {
      expect(selectTrackKey(KEYS, used)).toBe("music/dark/track-b.mp3");
    }
  });

  it("pool esgotado → repete em vez de não publicar (M-39)", () => {
    const used = new Set([
      "music/dark/track-a.mp3",
      "music/dark/track-b.mp3",
    ]);
    expect(selectTrackKey(KEYS, used)).toMatch(/\.mp3$/);
  });

  it("retorna null quando o bucket não tem áudio", () => {
    expect(selectTrackKey([], new Set())).toBeNull();
    expect(selectTrackKey(["music/dark/leiame.txt"], new Set())).toBeNull();
  });
});
