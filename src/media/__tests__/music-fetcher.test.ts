import { describe, it, expect, vi, beforeEach } from "vitest";

// fetchLibraryTrack mockado; normalizeMood/MUSIC_MOODS reais (são puros).
vi.mock("../music-library.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../music-library.js")>();
  return { ...actual, fetchLibraryTrack: vi.fn().mockResolvedValue(null) };
});

import { fetchBackgroundMusic } from "../music-fetcher.js";
import { fetchLibraryTrack, MUSIC_MOODS } from "../music-library.js";

const fetchLibraryTrackMock = vi.mocked(fetchLibraryTrack);

describe("music-fetcher (M-41)", () => {
  beforeEach(() => {
    fetchLibraryTrackMock.mockClear();
    fetchLibraryTrackMock.mockResolvedValue(null);
  });

  it("tendência válida vem primeiro, depois o mood do nicho", async () => {
    await fetchBackgroundMusic("saude", "dark");
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    expect(order[0]).toBe("dark");
    expect(order[1]).toBe("chill"); // mood da família SAUDE
  });

  it("sem tendência, começa pelo mood do nicho", async () => {
    await fetchBackgroundMusic("fitness");
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    expect(order[0]).toBe("energetic");
  });

  it("tendência irreconhecível é ignorada (nicho assume)", async () => {
    await fetchBackgroundMusic("gastronomia", "sertanejo raiz");
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    expect(order[0]).toBe("acoustic");
  });

  it("ordem inclui todos os moods da biblioteca como fallback", async () => {
    await fetchBackgroundMusic("nicho desconhecido", null);
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    for (const mood of MUSIC_MOODS) {
      expect(order).toContain(mood);
    }
  });

  it("repassa o resultado da biblioteca (Buffer e null)", async () => {
    const buf = Buffer.from("mp3");
    fetchLibraryTrackMock.mockResolvedValueOnce(buf);
    expect(await fetchBackgroundMusic("saude")).toBe(buf);
    expect(await fetchBackgroundMusic("saude")).toBeNull();
  });

  it("M-66: mood do post (3º arg) vem ANTES da tendência e do nicho", async () => {
    await fetchBackgroundMusic("saude", "dark", "cinematic");
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    expect(order[0]).toBe("cinematic"); // tom do post manda
    expect(order[1]).toBe("dark"); // depois a tendência do dia
  });

  it("M-66: mood do post inválido é ignorado (cai na tendência)", async () => {
    await fetchBackgroundMusic("saude", "dark", "épico demais");
    const order = fetchLibraryTrackMock.mock.calls[0][0];
    expect(order[0]).toBe("dark");
  });
});
