// src/engagement/comment-draft-writer.test.ts
//
// M-182 — Testes do gerador de rascunho da pauta de comentários.
// Partes PURAS testadas sem rede: buildCommentDraftPrompt e parseCommentDraft.
// Testes de rede (generateCommentDraft): mockados via vi.mock no topo do módulo.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock estático (vi.mock é hoisted pelo Vitest antes de qualquer import).
// Controla o que generateContent devolve sem tocar na rede real.
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: vi.fn().mockReturnValue({
      generateContent: vi.fn().mockResolvedValue({
        response: { text: () => "Conteúdo de rascunho gerado pelo mock." },
      }),
    }),
  })),
}));

import {
  buildCommentDraftPrompt,
  parseCommentDraft,
  generateCommentDraft,
  type CommentDraftInput,
} from "./comment-draft-writer.js";
import { GoogleGenerativeAI } from "@google/generative-ai";

const BASE_INPUT: CommentDraftInput = {
  postTitle:
    "O Gemini 2.5 Pro agora lê PDFs inteiros em segundos. Testei aqui e ficou absurdo.",
  postUrl: "https://www.instagram.com/p/abc123/",
  postAuthor: "@rowancheung",
  platform: "instagram",
  niche: "inteligência artificial",
  strategy: null,
};

describe("buildCommentDraftPrompt (M-182)", () => {
  it("contém o post e as regras obrigatórias", () => {
    const prompt = buildCommentDraftPrompt(BASE_INPUT);
    expect(prompt).toContain("O Gemini 2.5 Pro");
    expect(prompt).toContain("@rowancheung");
    expect(prompt).toContain("200 caracteres");
    expect(prompt).toContain("SKIP");
  });

  it("proíbe mencionar o @ da conta e convidar a seguir", () => {
    const prompt = buildCommentDraftPrompt(BASE_INPUT);
    expect(prompt).toMatch(/NUNCA mencione seu @/);
    // O prompt usa "convide a seguir" (imperativo) — verifica o conceito.
    expect(prompt).toMatch(/convid[ae] a seguir/);
  });

  it("proíbe promessas e links", () => {
    const prompt = buildCommentDraftPrompt(BASE_INPUT);
    expect(prompt).toMatch(/NUNCA prometa resultados/i);
  });

  it("injeta a voz da marca quando estratégia presente", () => {
    const prompt = buildCommentDraftPrompt({
      ...BASE_INPUT,
      strategy: {
        positioning: "O criador que simplifica IA para leigos",
        objective: "",
        metric: "",
        offer: { what: "", monetization: "" },
        icp: { who: "", pains: "", desires: "", transformation: "" },
        pillars: [{ name: "Educação", description: "" }],
        funnelMix: { topo: 70, meio: 20, fundo: 10 },
        voice: {
          tone: "amigo e direto, sem jargão",
          dos: ["usar exemplos concretos"],
          donts: ["usar corporativês"],
        },
        kpis: ["engajamento"],
      },
    });
    expect(prompt).toContain("amigo e direto, sem jargão");
    expect(prompt).toContain("O criador que simplifica IA para leigos");
    expect(prompt).toContain("usar exemplos concretos");
  });

  it("post sem caption gera bloco de fallback (não crashea)", () => {
    const prompt = buildCommentDraftPrompt({ ...BASE_INPUT, postTitle: null });
    expect(prompt).not.toContain("CONTEÚDO DO POST:");
    expect(prompt).toContain("sem caption");
  });

  it("menciona a plataforma correta", () => {
    expect(buildCommentDraftPrompt(BASE_INPUT)).toContain("Instagram");
    expect(
      buildCommentDraftPrompt({ ...BASE_INPUT, platform: "x" })
    ).toContain("X (Twitter)");
  });

  // M-191 — CRITÉRIO DE QUALIDADE: o prompt deve orientar que o objetivo é
  // ganhar seguidores/visitas ao perfil, não apenas "ser relevante". Um comentário
  // que não desperta curiosidade sobre quem escreveu deve ser descartado (SKIP).
  it("M-191: prompt expressa o objetivo de fazer o leitor querer visitar o perfil", () => {
    const prompt = buildCommentDraftPrompt(BASE_INPUT);
    // O objetivo deve ser explícito: gerar curiosidade/visita, não só ser educado.
    expect(prompt).toMatch(/clic[ae]r no perfil|visita[rs]? ao perfil|clicar no perfil/i);
  });

  it("M-191: prompt inclui teste de qualidade explícito (critério anti-genérico)", () => {
    const prompt = buildCommentDraftPrompt(BASE_INPUT);
    // Deve haver um critério de teste: "vai querer saber mais sobre quem escreveu?"
    expect(prompt).toMatch(/querer saber mais|querer clicar|TESTE DE QUALIDADE/i);
  });

  it("M-191: caption de até 800 chars chega inteira ao prompt", () => {
    // Garante que posts com 700 chars chegam ao modelo sem truncagem.
    const longTitle = "A".repeat(700);
    const prompt = buildCommentDraftPrompt({ ...BASE_INPUT, postTitle: longTitle });
    expect(prompt).toContain("A".repeat(700));
  });

  it("M-191: caption acima de 800 chars é truncada no prompt (protege custo de tokens)", () => {
    const veryLongTitle = "B".repeat(1200);
    const prompt = buildCommentDraftPrompt({ ...BASE_INPUT, postTitle: veryLongTitle });
    // 800 chars de "B" devem estar presentes, mas não 1200
    expect(prompt).toContain("B".repeat(800));
    expect(prompt).not.toContain("B".repeat(801));
  });
});

describe("parseCommentDraft (M-182)", () => {
  it("retorna o texto limpo quando válido", () => {
    const result = parseCommentDraft(
      "Interessante — o contexto longo muda tudo pra análise de contratos."
    );
    expect(result).toBe(
      "Interessante — o contexto longo muda tudo pra análise de contratos."
    );
  });

  it("remove aspas e code fences", () => {
    expect(parseCommentDraft('"Que avanço!"')).toBe("Que avanço!");
    expect(parseCommentDraft("```\nBoa pergunta!\n```")).toBe("Boa pergunta!");
  });

  it("SKIP em qualquer caixa → null", () => {
    expect(parseCommentDraft("SKIP")).toBeNull();
    expect(parseCommentDraft("skip")).toBeNull();
    expect(parseCommentDraft("Skip.")).toBeNull();
  });

  it("vazio / whitespace → null", () => {
    expect(parseCommentDraft("   ")).toBeNull();
    expect(parseCommentDraft("")).toBeNull();
  });

  it("trunca rascunhos absurdamente longos (> 280)", () => {
    const out = parseCommentDraft("a".repeat(400));
    expect(out).toHaveLength(280);
    expect(out?.endsWith("...")).toBe(true);
  });
});

describe("generateCommentDraft (M-182 — mock de rede)", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const MockedGenAI = GoogleGenerativeAI as unknown as ReturnType<typeof vi.fn>;

  // Antes de cada teste: configura mock padrão que retorna texto válido.
  beforeEach(() => {
    MockedGenAI.mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({
        generateContent: vi.fn().mockResolvedValue({
          response: { text: () => "Conteúdo de rascunho gerado pelo mock." },
        }),
      }),
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey !== undefined) {
      process.env.GEMINI_API_KEY = originalKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  it("retorna 'unavailable' quando GEMINI_API_KEY ausente", async () => {
    delete process.env.GEMINI_API_KEY;
    const result = await generateCommentDraft(BASE_INPUT);
    expect(result.kind).toBe("unavailable");
  });

  it("retorna 'draft' quando o modelo devolve texto válido", async () => {
    process.env.GEMINI_API_KEY = "fake-key-valid";
    const result = await generateCommentDraft(BASE_INPUT);
    expect(result.kind).toBe("draft");
    if (result.kind === "draft") {
      expect(result.text).toContain("mock");
    }
  });

  it("retorna 'skip' quando o modelo devolve SKIP", async () => {
    process.env.GEMINI_API_KEY = "fake-key-skip";
    MockedGenAI.mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({
        generateContent: vi.fn().mockResolvedValue({
          response: { text: () => "SKIP" },
        }),
      }),
    }));
    const result = await generateCommentDraft(BASE_INPUT);
    expect(result.kind).toBe("skip");
  });

  it("retorna 'unavailable' em falha de rede (nunca lança)", async () => {
    process.env.GEMINI_API_KEY = "fake-key-error";
    MockedGenAI.mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({
        generateContent: vi.fn().mockRejectedValue(new Error("Network error")),
      }),
    }));
    const result = await generateCommentDraft(BASE_INPUT);
    expect(result.kind).toBe("unavailable");
  });
});
