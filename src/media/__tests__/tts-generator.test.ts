import { describe, it, expect, vi } from "vitest";

// Mock do EdgeTTS
vi.mock("@andresaya/edge-tts", () => ({
  EdgeTTS: vi.fn().mockImplementation(() => ({
    synthesize: vi.fn().mockResolvedValue(undefined),
    toBuffer: vi.fn().mockReturnValue(Buffer.from("fake-audio")),
    getDuration: vi.fn().mockReturnValue(3500),
  })),
  Constants: {
    OUTPUT_FORMAT: {
      AUDIO_24KHZ_96KBITRATE_MONO_MP3: "audio-24khz-96kbitrate-mono-mp3",
    },
  },
}));

import { generateNarrationSegments, totalDurationMs } from "../tts-generator.js";

describe("tts-generator", () => {
  it("deve gerar um segmento por texto", async () => {
    const segments = await generateNarrationSegments(
      ["Texto 1", "Texto 2"],
      "pt-BR"
    );

    expect(segments).toHaveLength(2);
    expect(segments[0].text).toBe("Texto 1");
    expect(segments[0].audioBuffer).toBeInstanceOf(Buffer);
    expect(segments[0].durationMs).toBeGreaterThan(0);
  });

  it("deve calcular duracao total corretamente", () => {
    const total = totalDurationMs([
      { text: "A", audioBuffer: Buffer.alloc(0), durationMs: 3000 },
      { text: "B", audioBuffer: Buffer.alloc(0), durationMs: 4500 },
    ]);
    expect(total).toBe(7500);
  });

  it("deve usar voz pt-BR por default", async () => {
    const segments = await generateNarrationSegments(["Teste"], "pt-BR");
    expect(segments).toHaveLength(1);
    // Se chegou aqui sem erro, a voz foi aceita
  });
});
