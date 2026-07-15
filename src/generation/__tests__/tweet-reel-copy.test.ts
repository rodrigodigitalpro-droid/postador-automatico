// M-129 — LEGENDA ESPECÍFICA DA NOTÍCIA (tweet-reel-copy): parse tolerante +
// defesa dupla determinística (hard slop na caption → null; hashtags pela
// denylist + teto de 8) e falha graciosa (QUALQUER problema → null → o caller
// cai na legenda determinística). Tudo SEM rede: o SDK do Gemini é mockado no
// módulo (padrão dos vizinhos — visual-qa.test).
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
  generateTweetReelCopy,
  parseTweetReelCopy,
  buildTweetReelCopyPrompt,
} from "../tweet-reel-copy.js";
import { HASHTAG_CAP } from "../anti-slop-guard.js";

/** Resposta fake do SDK: result.response.text() devolve `raw`. */
function geminiResponse(raw: string) {
  return { response: { text: () => raw } };
}

const input = () => ({
  tweetText:
    "OpenAI just made Sora free for everyone. No waitlist, no subscription.",
  phrase: "A OpenAI liberou o Sora de graça pra todo mundo — sem fila.",
  author: "@rowancheung",
  niche: "inteligência artificial",
});

const goodJson = JSON.stringify({
  caption:
    "A OpenAI acabou de liberar o Sora de graça.\nSem lista de espera e sem assinatura.\nVocê vai testar?",
  hashtags: ["sora", "openai", "geracaodevideo"],
});

describe("parseTweetReelCopy (puro)", () => {
  it("aceita JSON limpo e devolve caption + hashtags sanitizadas", () => {
    const copy = parseTweetReelCopy(goodJson);
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("liberar o Sora de graça");
    expect(copy!.hashtags).toEqual(["sora", "openai", "geracaodevideo"]);
  });

  it("tolera markdown fences em volta do JSON", () => {
    expect(parseTweetReelCopy("```json\n" + goodJson + "\n```")).not.toBeNull();
  });

  it("limpa markdown de ênfase da caption (o IG mostra os símbolos literais)", () => {
    const copy = parseTweetReelCopy(
      JSON.stringify({
        caption:
          "O **Sora** ficou grátis pra todo mundo agora.\nSalva pra testar depois.",
        hashtags: ["sora"],
      })
    );
    expect(copy!.caption).not.toContain("**");
    expect(copy!.caption).toContain("O Sora ficou grátis");
  });

  it("JSON inválido / caption ausente / caption curta demais → null", () => {
    expect(parseTweetReelCopy("não é json")).toBeNull();
    expect(parseTweetReelCopy("[]")).toBeNull();
    expect(parseTweetReelCopy('{"hashtags":["sora"]}')).toBeNull();
    expect(parseTweetReelCopy('{"caption":"ok","hashtags":[]}')).toBeNull();
  });

  it("DEFESA DUPLA: caption com 'link na bio' → null (CTA desonesta)", () => {
    expect(
      parseTweetReelCopy(
        JSON.stringify({
          caption:
            "O Sora ficou grátis pra todo mundo.\nLink na bio pra você testar agora.",
          hashtags: ["sora"],
        })
      )
    ).toBeNull();
  });

  it("DEFESA DUPLA: caption prometendo envio por DM → null", () => {
    expect(
      parseTweetReelCopy(
        JSON.stringify({
          caption:
            "O Sora ficou grátis pra todo mundo.\nComenta IA que eu te mando no direct o guia.",
          hashtags: ["sora"],
        })
      )
    ).toBeNull();
  });

  it("DEFESA DUPLA: caption com URL inventada → null (link real é só do motor)", () => {
    expect(
      parseTweetReelCopy(
        JSON.stringify({
          caption:
            "O Sora ficou grátis pra todo mundo.\nAcesse sora-gratis.com.br pra testar.",
          hashtags: ["sora"],
        })
      )
    ).toBeNull();
  });

  it("hashtags: genéricas caem (denylist) e o teto de 8 é aplicado", () => {
    const many = [
      "viral", // genérica → fora
      "fyp", // genérica → fora
      "sora",
      "openai",
      "geracaodevideo",
      "iagenerativa",
      "videocomia",
      "texttovideo",
      "ferramentasdeia",
      "noticiasdeia",
      "tecnologiabr", // 9ª específica → cortada pelo teto
    ];
    const copy = parseTweetReelCopy(
      JSON.stringify({
        caption: "O Sora ficou grátis pra todo mundo testar hoje.",
        hashtags: many,
      })
    );
    expect(copy!.hashtags).toHaveLength(HASHTAG_CAP);
    expect(copy!.hashtags).not.toContain("viral");
    expect(copy!.hashtags).not.toContain("fyp");
    expect(copy!.hashtags[0]).toBe("sora");
  });

  it("hashtags ausentes/não-array são toleradas ([] — a caption é o núcleo)", () => {
    const copy = parseTweetReelCopy(
      JSON.stringify({
        caption: "O Sora ficou grátis pra todo mundo testar hoje.",
      })
    );
    expect(copy).not.toBeNull();
    expect(copy!.hashtags).toEqual([]);
  });
});

describe("buildTweetReelCopyPrompt (puro)", () => {
  it("ancora o tweet como ÚNICA fonte de fatos e o autor como só contexto", () => {
    const prompt = buildTweetReelCopyPrompt(input());
    expect(prompt).toContain("ÚNICA fonte de fatos");
    expect(prompt).toContain(input().tweetText);
    expect(prompt).toContain("NÃO escreva crédito");
    expect(prompt).toContain("@rowancheung");
    expect(prompt).toContain("português do Brasil");
  });

  it("omite as linhas de nicho/autor quando ausentes", () => {
    const prompt = buildTweetReelCopyPrompt({
      tweetText: "algo aconteceu",
      phrase: "frase do reel",
    });
    expect(prompt).not.toContain("Nicho da página");
    expect(prompt).not.toContain("Autor do tweet");
  });
});

describe("generateTweetReelCopy (chamada mockada ao Gemini)", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
    // Silencia os warns esperados (fallback/indisponível) no relatório.
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    vi.restoreAllMocks();
  });

  it("sucesso: JSON válido → {caption, hashtags}", async () => {
    generateContentMock.mockResolvedValue(geminiResponse(goodJson));
    const copy = await generateTweetReelCopy(input());
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("Sora");
    expect(copy!.hashtags).toContain("openai");
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("JSON inválido → null (fallback pra legenda determinística)", async () => {
    generateContentMock.mockResolvedValue(geminiResponse("resposta sem json"));
    expect(await generateTweetReelCopy(input())).toBeNull();
  });

  it("caption com link-na-bio → null mesmo com JSON válido (defesa dupla)", async () => {
    generateContentMock.mockResolvedValue(
      geminiResponse(
        JSON.stringify({
          caption:
            "O Sora ficou grátis pra todo mundo.\nCorre que o link tá na bio.",
          hashtags: ["sora"],
        })
      )
    );
    expect(await generateTweetReelCopy(input())).toBeNull();
  });

  it("erro do SDK (não-quota) → null, NUNCA lança", async () => {
    generateContentMock.mockRejectedValue(new Error("boom de rede"));
    await expect(generateTweetReelCopy(input())).resolves.toBeNull();
  });

  it("sem GEMINI_API_KEY → null SEM chamar a API", async () => {
    delete process.env.GEMINI_API_KEY;
    expect(await generateTweetReelCopy(input())).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("sem texto do tweet → null SEM chamar a API (nada pra ancorar)", async () => {
    expect(
      await generateTweetReelCopy({ ...input(), tweetText: "   " })
    ).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });
});
