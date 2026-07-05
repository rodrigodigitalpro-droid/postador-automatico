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

// M-109 — o caminho Gemini TTS converte PCM→MP3 via ffmpeg (execFile) e escreve/
// lê arquivos temporários. Stubamos child_process e fs/promises pra o teste do
// preset de voz rodar offline e determinístico (sem ffmpeg real, sem disco).
vi.mock("child_process", () => ({
  execFile: vi.fn(
    (
      _bin: string,
      _args: string[],
      _opts: unknown,
      cb: (err: unknown, res: { stdout: string; stderr: string }) => void
    ) => cb(null, { stdout: "", stderr: "" })
  ),
}));

vi.mock("fs/promises", () => ({
  default: {
    writeFile: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn().mockResolvedValue(Buffer.from("gemini-mp3")),
    unlink: vi.fn().mockResolvedValue(undefined),
  },
}));

import {
  generateNarrationSegments,
  totalDurationMs,
  fitSegmentCount,
} from "../tts-generator.js";

const seg = (durationMs: number) => ({
  text: "x",
  audioBuffer: Buffer.alloc(0),
  durationMs,
});

describe("fitSegmentCount (M-87 — apara reel longo em vez de abortar)", () => {
  it("cabe inteiro → mantém todas as cenas", () => {
    expect(fitSegmentCount([seg(20000), seg(30000), seg(25000)], 90000)).toBe(3);
  });
  it("estoura → mantém só as cenas ANTES de passar do teto", () => {
    // 40+40=80 ok; +40=120 estoura no índice 2 → mantém 2
    expect(fitSegmentCount([seg(40000), seg(40000), seg(40000)], 90000)).toBe(2);
  });
  it("1ª cena já estoura → retorna 1 (caso anômalo, caller decide)", () => {
    expect(fitSegmentCount([seg(95000), seg(10000)], 90000)).toBe(1);
  });
  it("soma exatamente no teto → mantém todas", () => {
    expect(fitSegmentCount([seg(45000), seg(45000)], 90000)).toBe(2);
  });
});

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

  // ── M-109 — preset de voz do reel (masculina/feminina) ──
  describe("voicePreset (M-109 #controle-de-marca)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete process.env.GEMINI_TTS_API_KEY;
      delete process.env.GEMINI_TTS_VOICE;
      delete process.env.TTS_PROVIDER;
    });

    // Resposta Gemini TTS válida (inlineData base64 = PCM cru fake).
    const geminiOk = () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        candidates: [
          { content: { parts: [{ inlineData: { data: Buffer.from("pcm").toString("base64") } }] } },
        ],
      }),
    });

    it("preset 'feminina' usa a voz Kore no Gemini TTS", async () => {
      process.env.GEMINI_TTS_API_KEY = "gk";
      const fetchMock = vi.fn().mockResolvedValue(geminiOk());
      vi.stubGlobal("fetch", fetchMock);

      await generateNarrationSegments(["Olá"], "pt-BR", "feminina");

      const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
      expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
        "Kore"
      );
    });

    it("preset 'masculina' usa a voz Charon no Gemini TTS", async () => {
      process.env.GEMINI_TTS_API_KEY = "gk";
      const fetchMock = vi.fn().mockResolvedValue(geminiOk());
      vi.stubGlobal("fetch", fetchMock);

      await generateNarrationSegments(["Olá"], "pt-BR", "masculina");

      const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
      expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
        "Charon"
      );
    });

    it("preset VENCE a env GEMINI_TTS_VOICE (a escolha do cliente manda)", async () => {
      process.env.GEMINI_TTS_API_KEY = "gk";
      process.env.GEMINI_TTS_VOICE = "Puck"; // env do operador
      const fetchMock = vi.fn().mockResolvedValue(geminiOk());
      vi.stubGlobal("fetch", fetchMock);

      await generateNarrationSegments(["Olá"], "pt-BR", "feminina");

      const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
      expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
        "Kore"
      );
    });

    it("sem preset, a env GEMINI_TTS_VOICE continua mandando (comportamento atual)", async () => {
      process.env.GEMINI_TTS_API_KEY = "gk";
      process.env.GEMINI_TTS_VOICE = "Puck";
      const fetchMock = vi.fn().mockResolvedValue(geminiOk());
      vi.stubGlobal("fetch", fetchMock);

      await generateNarrationSegments(["Olá"], "pt-BR");

      const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
      expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
        "Puck"
      );
    });
  });
});
