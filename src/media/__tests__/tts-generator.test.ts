import { describe, it, expect, vi, afterEach } from "vitest";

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

  // ── M-74 — provider LMNT (voz clonada do dono) ──
  describe("LMNT (M-74)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete process.env.TTS_PROVIDER;
      delete process.env.LMNT_API_KEY;
      delete process.env.LMNT_VOICE_ID;
    });

    const abOf = (s: string) => {
      const u8 = new TextEncoder().encode(s);
      return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    };

    it("usa o LMNT (voz clonada default do fundador) quando TTS_PROVIDER=lmnt", async () => {
      process.env.TTS_PROVIDER = "lmnt";
      process.env.LMNT_API_KEY = "lmnt-key";
      const fetchMock = vi
        .fn()
        .mockResolvedValue({ ok: true, arrayBuffer: async () => abOf("lmnt-mp3") });
      vi.stubGlobal("fetch", fetchMock);

      const segments = await generateNarrationSegments(["Olá pessoal"], "pt-BR");

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, opts] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain("api.lmnt.com/v1/ai/speech/bytes");
      expect((opts.headers as Record<string, string>)["X-API-Key"]).toBe("lmnt-key");
      const body = JSON.parse(opts.body as string);
      expect(body.voice).toBe("v_fS5pVoQrmzRaozkusveg8i"); // voz default do fundador
      expect(body.language).toBe("pt"); // ISO 639-1 de "pt-BR"
      expect(body.format).toBe("mp3");
      expect(segments[0].audioBuffer.toString()).toBe("lmnt-mp3");
    });

    it("respeita LMNT_VOICE_ID custom", async () => {
      process.env.TTS_PROVIDER = "lmnt";
      process.env.LMNT_API_KEY = "k";
      process.env.LMNT_VOICE_ID = "v_outra";
      const fetchMock = vi
        .fn()
        .mockResolvedValue({ ok: true, arrayBuffer: async () => abOf("x") });
      vi.stubGlobal("fetch", fetchMock);

      await generateNarrationSegments(["t"], "pt-BR");
      const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
      expect(body.voice).toBe("v_outra");
    });

    it("cai pro Edge TTS se o LMNT falhar (degradação graciosa, nunca quebra o reel)", async () => {
      process.env.TTS_PROVIDER = "lmnt";
      process.env.LMNT_API_KEY = "k";
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) })
      );
      const segments = await generateNarrationSegments(["t"], "pt-BR");
      expect(segments).toHaveLength(1);
      expect(segments[0].audioBuffer).toBeInstanceOf(Buffer); // Edge mock cobriu
    });
  });
});
