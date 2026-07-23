// M-126 — EDITOR-CHEFE VISUAL (visual-qa): parse do veredito, decisão de retry
// dirigido e decisão de integração (reprova força 'pending' + notas). Tudo SEM
// rede: o SDK do Gemini é mockado no módulo (padrão dos vizinhos).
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
  reviewRenderedPost,
  parseVisualQaVerdict,
  selectImageRetryTargets,
  applyVisualQaToPublication,
  summarizeVisualQaVerdict,
  isImageFixQuery,
  buildVisualQaPrompt,
  VISUAL_QA_MAX_IMAGES,
  VISUAL_QA_NOTE_PREFIX,
  type VisualQaVerdict,
} from "../visual-qa.js";

/** Resposta fake do SDK: result.response.text() devolve `raw`. */
function geminiResponse(raw: string) {
  return { response: { text: () => raw } };
}

const passJson = JSON.stringify({ pass: true, scrollStopper: 8, issues: [] });

const failJson = JSON.stringify({
  pass: false,
  scrollStopper: 3,
  issues: [
    {
      slideIndex: 0,
      type: "imagem-incoerente",
      detail: "Foto de livro físico num post sobre PDF (PDF é tela).",
      fix: "pdf document laptop screen",
    },
  ],
});

describe("parseVisualQaVerdict (M-126)", () => {
  it("aprova: JSON limpo com pass=true e nota alta", () => {
    const v = parseVisualQaVerdict(passJson);
    expect(v).toEqual({ pass: true, scrollStopper: 8, issues: [] });
  });

  it("reprova com fix de query de imagem (caso real do livro vs PDF)", () => {
    const v = parseVisualQaVerdict(failJson);
    expect(v).not.toBeNull();
    expect(v!.pass).toBe(false);
    expect(v!.issues).toHaveLength(1);
    expect(v!.issues[0].type).toBe("imagem-incoerente");
    expect(v!.issues[0].fix).toBe("pdf document laptop screen");
  });

  it("tolera markdown fences e texto em volta do JSON", () => {
    const dirty = "```json\n" + passJson + "\n```";
    expect(parseVisualQaVerdict(dirty)?.pass).toBe(true);
    const noisy = `Veredito abaixo:\n${failJson}\nfim.`;
    expect(parseVisualQaVerdict(noisy)?.pass).toBe(false);
  });

  it("JSON inválido / fora do contrato → null", () => {
    expect(parseVisualQaVerdict("não é json")).toBeNull();
    expect(parseVisualQaVerdict("[]")).toBeNull();
    // pass ausente ou não-booleano → fora do contrato.
    expect(parseVisualQaVerdict('{"scrollStopper": 8, "issues": []}')).toBeNull();
    // scrollStopper não-numérico → fora do contrato.
    expect(
      parseVisualQaVerdict('{"pass": true, "scrollStopper": "alta", "issues": []}')
    ).toBeNull();
  });

  it("DEFESA DUPLA: modelo diz pass=true MAS há issue de marca → reprova determinístico", () => {
    const v = parseVisualQaVerdict(
      JSON.stringify({
        pass: true,
        scrollStopper: 9,
        issues: [
          {
            slideIndex: 2,
            type: "marca-terceiro",
            detail: "Selo da OpenAI num post que critica depender do ChatGPT.",
            fix: "person laptop comparison tools",
          },
        ],
      })
    );
    expect(v!.pass).toBe(false);
  });

  it("DEFESA DUPLA: scrollStopper < 5 reprova mesmo com pass=true e sem issues", () => {
    const v = parseVisualQaVerdict(
      JSON.stringify({ pass: true, scrollStopper: 4, issues: [] })
    );
    expect(v!.pass).toBe(false);
    expect(v!.scrollStopper).toBe(4);
  });

  it("issue de tipo desconhecido vira 'outro'; slideIndex inválido vira null; nota clampada", () => {
    const v = parseVisualQaVerdict(
      JSON.stringify({
        pass: true,
        scrollStopper: 42,
        issues: [
          { slideIndex: -3, type: "esquisito", detail: "algo", fix: "" },
          "lixo",
        ],
      })
    );
    expect(v!.scrollStopper).toBe(10);
    expect(v!.issues).toEqual([
      { slideIndex: null, type: "outro", detail: "algo", fix: "" },
    ]);
    // "outro" não é veto determinístico e nota >= 5 → pass do modelo prevalece.
    expect(v!.pass).toBe(true);
  });
});

describe("isImageFixQuery / selectImageRetryTargets (M-126)", () => {
  it("aceita query curta EN e rejeita frase de copy", () => {
    expect(isImageFixQuery("pdf document laptop screen")).toBe(true);
    expect(isImageFixQuery("world cup trophy")).toBe(true);
    expect(isImageFixQuery("")).toBe(false);
    expect(
      isImageFixQuery("Reescreva a legenda ensinando o passo a passo do truque.")
    ).toBe(false);
  });

  it("seleciona só issues de imagem com slideIndex válido e fix usável, dedup por slide", () => {
    const verdict: VisualQaVerdict = {
      pass: false,
      scrollStopper: 3,
      issues: [
        {
          slideIndex: 0,
          type: "imagem-incoerente",
          detail: "livro vs pdf",
          fix: "pdf document laptop screen",
        },
        // duplicata do mesmo slide → ignorada (a 1ª vence)
        {
          slideIndex: 0,
          type: "marca-terceiro",
          detail: "logo",
          fix: "clean desk laptop",
        },
        // fora do range → ignorada
        {
          slideIndex: 9,
          type: "imagem-incoerente",
          detail: "x",
          fix: "server room",
        },
        // tipo de copy → não é retry de imagem
        {
          slideIndex: 1,
          type: "tease-sem-entrega",
          detail: "promete truque e não ensina",
          fix: "Ensine o passo concreto na legenda.",
        },
        // fix não-query (frase) → ignorada
        {
          slideIndex: 2,
          type: "imagem-incoerente",
          detail: "y",
          fix: "Troque a foto por algo que mostre a tela do app, por favor.",
        },
        // sem slideIndex → não dá pra re-renderizar dirigido
        { slideIndex: null, type: "marca-terceiro", detail: "z", fix: "office desk" },
      ],
    };
    expect(selectImageRetryTargets(verdict, 5)).toEqual([
      { slideIndex: 0, query: "pdf document laptop screen" },
    ]);
  });
});

describe("applyVisualQaToPublication (M-126 — decisão de integração)", () => {
  const failVerdict = parseVisualQaVerdict(failJson)!;

  it("FAIL força 'approved' → 'pending' e escreve as notas com o prefixo do editor", () => {
    const out = applyVisualQaToPublication({
      status: "approved",
      qualityNotes: null,
      verdict: failVerdict,
    });
    expect(out.status).toBe("pending");
    expect(out.qualityNotes).toMatch(/^\[Editor visual\] /);
    expect(out.qualityNotes).toContain("slide 1");
    expect(out.qualityNotes).toContain("imagem-incoerente");
    expect(out.qualityNotes).toContain("pdf document laptop screen");
  });

  it("FAIL preserva as notas do quality-gate existentes (anexa, não substitui)", () => {
    const out = applyVisualQaToPublication({
      status: "approved",
      qualityNotes: "hook fraco — abra com número.",
      verdict: failVerdict,
    });
    expect(out.status).toBe("pending");
    expect(out.qualityNotes).toContain("hook fraco — abra com número.");
    expect(out.qualityNotes).toContain(VISUAL_QA_NOTE_PREFIX.trim());
  });

  it("PASS e null (juiz indisponível) deixam status/notas intactos", () => {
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
        qualityNotes: "nota",
        verdict: null,
      })
    ).toEqual({ status: "approved", qualityNotes: "nota" });
    expect(
      applyVisualQaToPublication({
        status: "pending",
        qualityNotes: null,
        verdict: undefined,
      })
    ).toEqual({ status: "pending", qualityNotes: null });
  });

  it("summarize inclui a nota de scroll-stopper e limita as issues a 4", () => {
    const verdict: VisualQaVerdict = {
      pass: false,
      scrollStopper: 2,
      issues: Array.from({ length: 6 }, (_, i) => ({
        slideIndex: i,
        type: "legibilidade" as const,
        detail: `problema ${i}`,
        fix: "",
      })),
    };
    const s = summarizeVisualQaVerdict(verdict);
    expect(s).toContain("scroll-stopper 2/10");
    expect(s).toContain("problema 3");
    expect(s).not.toContain("problema 4");
  });
});

describe("reviewRenderedPost (M-126 — chamada mockada ao Gemini)", () => {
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
    images: [Buffer.from("png-fake")],
    caption: "Legenda com CTA único.",
    format: "carousel" as const,
    niche: "IA",
  });

  it("resposta PASS do modelo → veredito aprovado", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(passJson));
    const v = await reviewRenderedPost(input());
    expect(v).toEqual({ pass: true, scrollStopper: 8, issues: [] });
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("resposta FAIL com fix de query → veredito reprovado com issues", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(failJson));
    const v = await reviewRenderedPost(input());
    expect(v!.pass).toBe(false);
    expect(v!.issues[0].fix).toBe("pdf document laptop screen");
  });

  it("JSON inválido do modelo → null (juiz indisponível, fluxo intacto)", async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse("resposta solta sem json"));
    expect(await reviewRenderedPost(input())).toBeNull();
  });

  it("erro de rede/API → null (NUNCA lança)", async () => {
    generateContentMock.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await reviewRenderedPost(input())).toBeNull();
  });

  it("kill-switch VISUAL_QA=off → null SEM chamar a API", async () => {
    process.env.VISUAL_QA = "off";
    expect(await reviewRenderedPost(input())).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("sem GEMINI_API_KEY → null sem chamar a API", async () => {
    delete process.env.GEMINI_API_KEY;
    expect(await reviewRenderedPost(input())).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("sem imagens → null sem chamar a API", async () => {
    generateContentMock.mockResolvedValue(geminiResponse(passJson));
    expect(
      await reviewRenderedPost({ ...input(), images: [] })
    ).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it(`teto de ${VISUAL_QA_MAX_IMAGES} imagens por revisão (excedente truncado)`, async () => {
    generateContentMock.mockResolvedValueOnce(geminiResponse(passJson));
    const many = Array.from({ length: 14 }, (_, i) => Buffer.from(`img-${i}`));
    await reviewRenderedPost({ ...input(), images: many });
    // 1 parte de texto + N partes inlineData.
    const parts = generateContentMock.mock.calls[0][0] as unknown[];
    expect(parts).toHaveLength(1 + VISUAL_QA_MAX_IMAGES);
  });

  it("prompt carrega a régua do fundador (PDF=tela, marcas de terceiro, CTA única)", () => {
    const prompt = buildVisualQaPrompt({
      caption: "cap",
      format: "carousel",
      niche: "IA",
      imageCount: 3,
    });
    expect(prompt).toContain("LIVRO físico");
    expect(prompt).toContain("MARCAS DE TERCEIROS");
    expect(prompt).toContain("SCROLL-STOPPER");
    expect(prompt).toContain("UMA só chamada de ação");
    expect(prompt).toContain("cap");
  });

  it("M-179 — template typographic: régua (a) NÃO exige foto coerente, julga design tipográfico", () => {
    const prompt = buildVisualQaPrompt({
      caption: "cap",
      format: "carousel",
      niche: "IA",
      imageCount: 6,
      template: "typographic",
    });
    // (a) vira DESIGN TIPOGRÁFICO — sem exigência de foto/"objeto na imagem"
    expect(prompt).toContain("DESIGN TIPOGRÁFICO");
    expect(prompt).toContain("sem foto");
    expect(prompt).toContain('NUNCA aponte "imagem-incoerente" por falta de foto');
    // o exemplo do LIVRO físico (régua de foto) NÃO entra no tipográfico
    expect(prompt).not.toContain("LIVRO físico");
    // as DEMAIS réguas NÃO afrouxam: entrega da promessa, CTA única, scroll-stopper
    expect(prompt).toContain("ENTREGA DA PROMESSA");
    expect(prompt).toContain("UMA só chamada de ação");
    expect(prompt).toContain("SCROLL-STOPPER");
    // o fix nunca é uma query de foto no tipográfico (não há foto)
    expect(prompt).toContain("nunca uma query de foto");
  });

  it("M-179 — sem template (image/carrossel legado): mantém a régua de foto original", () => {
    const prompt = buildVisualQaPrompt({
      caption: "cap",
      format: "carousel",
      niche: "IA",
      imageCount: 3,
    });
    // sem o campo template, a régua de COERÊNCIA DA IMAGEM (com o LIVRO) segue viva
    expect(prompt).toContain("COERÊNCIA DA IMAGEM");
    expect(prompt).toContain("LIVRO físico");
    expect(prompt).not.toContain("DESIGN TIPOGRÁFICO");
  });
});
