// M-127 — extração de frames pro juiz visual do reel: só a lógica PURA de
// timestamps e a filosofia de falha (NUNCA lança). O ffmpeg REAL não roda aqui
// (determinístico, sem binário): apontamos FFMPEG_PATH pra um executável
// inexistente e provamos que a extração degrada pra [] — o padrão de prova
// visual com ffmpeg de verdade vive nos harnesses manuais (_reelv5-m112 etc.).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  frameTimestamps,
  extractReelFrames,
  REEL_QA_FRAME_COUNT,
} from "../reel-frames.js";

describe("frameTimestamps (M-127 — pura)", () => {
  it("devolve N pontos MÉDIOS de fatias iguais, em ordem crescente", () => {
    // 70s, 7 frames → midpoints a cada 10s: 5, 15, ..., 65
    const ts = frameTimestamps(70_000, 7);
    expect(ts).toEqual([5, 15, 25, 35, 45, 55, 65]);
  });

  it("evita t=0 e o instante final (fade/cartela)", () => {
    const ts = frameTimestamps(30_000, 8);
    expect(ts).toHaveLength(8);
    expect(ts[0]).toBeGreaterThan(0);
    expect(ts[ts.length - 1]).toBeLessThan(30);
  });

  it("default do mandato fica na janela 6-8 frames", () => {
    expect(REEL_QA_FRAME_COUNT).toBeGreaterThanOrEqual(6);
    expect(REEL_QA_FRAME_COUNT).toBeLessThanOrEqual(8);
  });

  it("duração/contagem inválidas → [] (sem NaN, sem lançar)", () => {
    expect(frameTimestamps(0, 7)).toEqual([]);
    expect(frameTimestamps(-5, 7)).toEqual([]);
    expect(frameTimestamps(NaN, 7)).toEqual([]);
    expect(frameTimestamps(10_000, 0)).toEqual([]);
  });
});

describe("extractReelFrames (M-127 — filosofia de falha: NUNCA lança)", () => {
  const prevFfmpeg = process.env.FFMPEG_PATH;
  beforeEach(() => {
    // Binário garantidamente inexistente → toda tentativa de frame falha.
    process.env.FFMPEG_PATH = "ffmpeg-inexistente-m127-qa";
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    if (prevFfmpeg === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = prevFfmpeg;
    vi.restoreAllMocks();
  });

  it("ffmpeg indisponível → [] (o reel segue sem juiz, produção intacta)", async () => {
    const frames = await extractReelFrames(Buffer.from("mp4-fake"), 30_000, 2);
    expect(frames).toEqual([]);
  });

  it("buffer vazio ou duração inválida → [] sem tocar o ffmpeg", async () => {
    expect(await extractReelFrames(Buffer.alloc(0), 30_000)).toEqual([]);
    expect(await extractReelFrames(Buffer.from("x"), 0)).toEqual([]);
  });
});
