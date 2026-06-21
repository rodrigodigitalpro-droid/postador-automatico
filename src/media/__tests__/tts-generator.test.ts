import { describe, it, expect, vi } from "vitest";

// Mock do EdgeTTS — evita QUALQUER chamada de rede ao serviço Edge TTS, que era a
// fonte do flake (timeout intermitente de 5000ms). O cliente é substituido por um
// stub que devolve um buffer falso sincronamente.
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

// Mock do fluent-ffmpeg — o gerador mede a duracao do audio com `ffprobe`, que
// spawna o binario FFmpeg real (subprocesso lento, dependente do ambiente, e que
// despeja ruido no stderr). Stubamos `ffprobe` para retornar uma duracao fixa de
// forma sincrona: o teste fica determinístico, offline e silencioso. Mantemos
// `setFfprobePath` como no-op pois o gerador pode chama-lo conforme env.
vi.mock("fluent-ffmpeg", () => ({
  default: {
    setFfprobePath: vi.fn(),
    ffprobe: vi.fn((_path: string, cb: (err: unknown, data: unknown) => void) =>
      cb(null, { format: { duration: 3.5 } })
    ),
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
