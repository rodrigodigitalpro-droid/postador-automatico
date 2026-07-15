// M-127 — EDITOR-CHEFE VISUAL do REEL (visual-qa): prompt/parse da variante de
// reel, veto determinístico do "reel-estatico" (queixa literal do fundador:
// "os mesmos slides dos carrosséis formando o vídeo") e decisão de integração
// (reel reprovado → 'pending' + notas). Tudo SEM rede: o SDK do Gemini é
// mockado no módulo (mesmo padrão do visual-qa.test.ts / M-126).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { generateContentMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
}));

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent: generateContentMock };
    }
  },
}));

import {
  reviewRenderedReel,
  buildReelVisualQaPrompt,
  parseVisualQaVerdict,
  applyVisualQaToPublication,
  visualQaEnabled,
  VISUAL_QA_MAX_IMAGES,
  VISUAL_QA_NOTE_PREFIX,
} from "../visual-qa.js";

/** Resposta fake do SDK: result.response.text() devolve `raw`. */
function geminiResponse(raw: string) {
  return { response: { text: () => raw } };
}

const passJson = JSON.stringify({ pass: true, scrollStopper: 8, issues: [] });

/** Reprovação REAL do mandato: frames são slides estáticos de carrossel. */
const staticReelJson = JSON.stringify({
  pass: false,
  scrollStopper: 2,
  issues: [
    {
      slideIndex: null,
      type: "reel-estatico",
      detail:
        "Todos os frames são cards de texto parados sobre o mesmo gradiente — slides de carrossel formando vídeo.",
      fix: "Regravar com b-roll real em todas as cenas de conteúdo (vídeo, não card).",
    },
  ],
});

describe("buildReelVisualQaPrompt (M-127 — régua do fundador pro reel)", () => {
  const prompt = buildReelVisualQaPrompt({
    script: "Cena 1: o vazamento.\nCena 2: como usar o truque no Gemini.",
    caption: "Legenda com CTA único.",
    niche: "IA",
    frameCount: 7,
  });

  it("carrega os 6 critérios do mandato (estático, coerência, marca, COMO, legibilidade, scroll)", () => {
    // (a) queixa literal do fundador — slides estáticos reprovam
    expect(prompt).toContain("SLIDES ESTÁTICOS");
    expect(prompt).toContain("os mesmos slides dos carrosséis formando o vídeo");
    expect(prompt).toContain("reel-estatico");
    // (b) coerência frame↔roteiro por cena
    expect(prompt).toContain("COERÊNCIA VISUAL↔ROTEIRO");
    // (c) marca de terceiro estranha
    expect(prompt).toContain("MARCAS DE TERCEIROS");
    // (d) roteiro entrega o COMO (completude M-112c)
    expect(prompt).toContain("ENTREGA DA PROMESSA");
    expect(prompt).toContain("passo concreto");
    // (e) legibilidade dos textos sobre vídeo
    expect(prompt).toContain("LEGIBILIDADE SOBRE VÍDEO");
    // (f) scrollStopper 0-10
    expect(prompt).toContain("SCROLL-STOPPER (0-10)");
  });

  it("embute roteiro, legenda, nicho e nº de frames", () => {
    expect(prompt).toContain("Cena 2: como usar o truque no Gemini.");
    expect(prompt).toContain("Legenda com CTA único.");
    expect(prompt).toContain('nicho "IA"');
    expect(prompt).toContain("7 frames");
  });

  it("contrato JSON lista o tipo reel-estatico no enum de issues", () => {
    expect(prompt).toContain(
      '"reel-estatico"|"imagem-incoerente"|"marca-terceiro"'
    );
  });
});

describe("parseVisualQaVerdict com reel-estatico (M-127 — veto determinístico)", () => {
  it("reprova o caso real: frames = slides estáticos de carrossel", () => {
    const v = parseVisualQaVerdict(staticReelJson);
    expect(v).not.toBeNull();
    expect(v!.pass).toBe(false);
    expect(v!.issues[0].type).toBe("reel-estatico");
  });

  it("DEFESA DUPLA: modelo diz pass=true MAS aponta reel-estatico → reprova", () => {
    const v = parseVisualQaVerdict(
      JSON.stringify({
        pass: true,
        scrollStopper: 9,
        issues: [
          {
            slideIndex: 2,
            type: "reel-estatico",
            detail: "Frames 2-5 são o mesmo card de texto parado.",
            fix: "Trocar por cenas de vídeo reais.",
          },
        ],
      })
    );
    expect(v!.pass).toBe(false);
  });
});

describe("reviewRenderedReel (M-127 — chamada mockada ao Gemini)", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.VISUAL_QA;
    // Silencia os warns esperados (juiz indisponível etc.) no relatório.
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.VISUAL_QA;
    vi.restoreAllMocks();
  });

  const input = () => ({
    frames: Array.from({ length: 7 }, (_, i) => Buffer.from(`frame-${i}`)),
    script: "Cena 1. Cena 2.",
    caption: "Legenda do reel.",
    niche: "IA",
  });

  it("resposta PASS do modelo → veredito aprovado", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(passJson));
    const v = await reviewRenderedReel(input());
    expect(v).toEqual({ pass: true, scrollStopper: 8, issues: [] });
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("resposta reel-estatico → veredito reprovado com a issue do mandato", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(staticReelJson));
    const v = await reviewRenderedReel(input());
    expect(v!.pass).toBe(false);
    expect(v!.issues[0].type).toBe("reel-estatico");
  });

  it("manda 1 parte de texto (prompt de REEL) + 1 parte inlineData por frame, em ordem", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(passJson));
    await reviewRenderedReel(input());
    const parts = generateContentMock.mock.calls[0][0] as Array<
      { text?: string; inlineData?: { mimeType: string; data: string } }
    >;
    expect(parts).toHaveLength(1 + 7);
    expect(parts[0].text).toContain("REEL");
    // frames viajam na ordem temporal, como JPEG (default do extractor)
    expect(parts[1].inlineData!.mimeType).toBe("image/jpeg");
    expect(Buffer.from(parts[1].inlineData!.data, "base64").toString()).toBe(
      "frame-0"
    );
    expect(Buffer.from(parts[7].inlineData!.data, "base64").toString()).toBe(
      "frame-6"
    );
  });

  it("JSON inválido do modelo → null (juiz indisponível, fluxo intacto)", async () => {
    generateContentMock.mockResolvedValueOnce(
      geminiResponse("resposta solta sem json")
    );
    expect(await reviewRenderedReel(input())).toBeNull();
  });

  it("erro de rede/API → null (NUNCA lança)", async () => {
    generateContentMock.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await reviewRenderedReel(input())).toBeNull();
  });

  it("kill-switch VISUAL_QA=off → null SEM chamar a API (e visualQaEnabled reflete)", async () => {
    process.env.VISUAL_QA = "off";
    expect(visualQaEnabled()).toBe(false);
    expect(await reviewRenderedReel(input())).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("visualQaEnabled() default LIGADO (sem env)", () => {
    expect(visualQaEnabled()).toBe(true);
  });

  it("sem GEMINI_API_KEY → null sem chamar a API", async () => {
    delete process.env.GEMINI_API_KEY;
    expect(await reviewRenderedReel(input())).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("sem frames → null sem chamar a API", async () => {
    generateContentMock.mockResolvedValue(geminiResponse(passJson));
    expect(await reviewRenderedReel({ ...input(), frames: [] })).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it(`teto de ${VISUAL_QA_MAX_IMAGES} frames por revisão (excedente truncado)`, async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(passJson));
    const many = Array.from({ length: 14 }, (_, i) => Buffer.from(`f-${i}`));
    await reviewRenderedReel({ ...input(), frames: many });
    const parts = generateContentMock.mock.calls[0][0] as unknown[];
    expect(parts).toHaveLength(1 + VISUAL_QA_MAX_IMAGES);
  });
});

describe("integração M-127: reel reprovado → 'pending' + notas (mesmo caminho do M-126)", () => {
  it("veredito reel-estatico força 'approved' → 'pending' com as notas do editor", () => {
    const verdict = parseVisualQaVerdict(staticReelJson)!;
    const out = applyVisualQaToPublication({
      status: "approved",
      qualityNotes: null,
      verdict,
    });
    expect(out.status).toBe("pending");
    expect(out.qualityNotes).toMatch(/^\[Editor visual\] /);
    expect(out.qualityNotes).toContain("reel-estatico");
    expect(out.qualityNotes).toContain("scroll-stopper 2/10");
  });

  it("reel reprovado ANEXA às notas do quality-gate (não substitui)", () => {
    const verdict = parseVisualQaVerdict(staticReelJson)!;
    const out = applyVisualQaToPublication({
      status: "approved",
      qualityNotes: "hook fraco — abra com número.",
      verdict,
    });
    expect(out.status).toBe("pending");
    expect(out.qualityNotes).toContain("hook fraco — abra com número.");
    expect(out.qualityNotes).toContain(VISUAL_QA_NOTE_PREFIX.trim());
  });

  it("reel aprovado ou juiz indisponível → status/notas intactos (nunca derruba)", () => {
    const passVerdict = parseVisualQaVerdict(passJson)!;
    expect(
      applyVisualQaToPublication({
        status: "approved",
        qualityNotes: null,
        verdict: passVerdict,
      })
    ).toEqual({ status: "approved", qualityNotes: null });
    expect(
      applyVisualQaToPublication({
        status: "approved",
        qualityNotes: null,
        verdict: null,
      })
    ).toEqual({ status: "approved", qualityNotes: null });
  });
});
