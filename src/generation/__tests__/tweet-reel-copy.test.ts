// M-129 — LEGENDA ESPECÍFICA DA NOTÍCIA (tweet-reel-copy): parse tolerante +
// defesa dupla determinística (hard slop na caption → null; hashtags pela
// denylist + teto de 8) e falha graciosa (QUALQUER problema → null → o caller
// cai na legenda determinística). Tudo SEM rede: o SDK do Gemini é mockado no
// módulo (padrão dos vizinhos — visual-qa.test).
//
// M-188 — testes adicionais:
//   • parseTweetReelCopy com sourceList valida nomes contra a fonte;
//   • nome inventado pelo modelo → null (trava determinística);
//   • fonte que NÃO é lista → sourceList=undefined → comportamento inalterado;
//   • buildTweetReelCopyPrompt com lista → contém instrução MODO LISTA;
//   • generateTweetReelCopy: legenda do caso real contém todos os 11 nomes
//     (modelo mockado devolve JSON com os nomes corretos).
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
  generateTweetReelCopyDetailed,
  parseTweetReelCopy,
  buildTweetReelCopyPrompt,
} from "../tweet-reel-copy.js";
import { HASHTAG_CAP } from "../anti-slop-guard.js";
import { detectSourceList } from "../source-list.js";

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

  it("hashtags: genéricas caem (denylist) e o teto de 5 é aplicado (M-233)", () => {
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
      "tecnologiabr", // da 6ª específica em diante → cortadas pelo teto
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

  it("M-233: o system instruction não pede mais que 5 hashtags", () => {
    const sys = buildTweetReelSystemInstruction(input());
    expect(sys).toContain("de 3 a 5 hashtags");
    expect(sys).not.toMatch(/de 3 a [6-9] hashtags|até [6-9] hashtags/);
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

// Fase 14 (2a) — generateTweetReelCopyDetailed diz POR QUE a legenda específica
// não saiu. De 24/11 a 01/12/2026 ela caiu na determinística em 6 de 13
// montagens por 503 do Gemini; com o motivo separado dá para distinguir "a API
// não respondeu" de "a resposta não servia". generateTweetReelCopy virou casca
// (os testes acima seguem valendo para ela, sem mudança).
describe("fase 14 (2a) — generateTweetReelCopyDetailed devolve o motivo", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    vi.restoreAllMocks();
  });

  it("sucesso → a copy e motivo null", async () => {
    generateContentMock.mockResolvedValue(geminiResponse(goodJson));
    const r = await generateTweetReelCopyDetailed(input());
    expect(r.motivo).toBeNull();
    expect(r.copy?.caption).toContain("Sora");
    expect(r.copy?.hashtags).toContain("openai");
  });

  it("JSON inválido → fora-do-contrato (o modelo respondeu, a resposta não serve)", async () => {
    generateContentMock.mockResolvedValue(geminiResponse("resposta sem json"));
    const r = await generateTweetReelCopyDetailed(input());
    expect(r.copy).toBeNull();
    expect(r.motivo).toBe("fora-do-contrato");
  });

  it("caption com link-na-bio → fora-do-contrato (defesa dupla)", async () => {
    generateContentMock.mockResolvedValue(
      geminiResponse(
        JSON.stringify({
          caption: "O Sora ficou grátis pra todo mundo.\nCorre que o link tá na bio.",
          hashtags: ["sora"],
        })
      )
    );
    expect((await generateTweetReelCopyDetailed(input())).motivo).toBe("fora-do-contrato");
  });

  it("resposta sem texto (bloqueada) → fora-do-contrato: a API respondeu", async () => {
    generateContentMock.mockResolvedValue({
      response: {
        text: () => {
          throw new Error("Text not available. Response was blocked due to SAFETY");
        },
      },
    });
    const r = await generateTweetReelCopyDetailed(input());
    expect(r.copy).toBeNull();
    expect(r.motivo).toBe("fora-do-contrato");
  });

  it("erro da API → erro-api, com a mensagem no detalhe; NUNCA lança", async () => {
    generateContentMock.mockRejectedValue(new Error("boom de rede"));
    const r = await generateTweetReelCopyDetailed(input());
    expect(r.copy).toBeNull();
    expect(r.motivo).toBe("erro-api");
    if (r.copy === null) expect(r.detalhe).toContain("boom de rede");
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("sem GEMINI_API_KEY → erro-api SEM chamar a API", async () => {
    delete process.env.GEMINI_API_KEY;
    const r = await generateTweetReelCopyDetailed(input());
    expect(r).toEqual({
      copy: null,
      motivo: "erro-api",
      detalhe: "GEMINI_API_KEY ausente",
    });
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("sem texto do tweet → fora-do-contrato SEM chamar a API", async () => {
    const r = await generateTweetReelCopyDetailed({ ...input(), tweetText: "   " });
    expect(r.copy).toBeNull();
    expect(r.motivo).toBe("fora-do-contrato");
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("a casca generateTweetReelCopy devolve exatamente o campo copy", async () => {
    generateContentMock.mockResolvedValue(geminiResponse(goodJson));
    const detalhado = await generateTweetReelCopyDetailed(input());
    expect(await generateTweetReelCopy(input())).toEqual(detalhado.copy);
    generateContentMock.mockResolvedValue(geminiResponse("resposta sem json"));
    expect(await generateTweetReelCopy(input())).toBeNull();
  });
});

// ─── M-188: testes do caminho de lista ───────────────────────────────────────

// Fixture: texto real da fonte (11 GitHub repos) — confirmado pelo fundador (29/07)
const REAL_SOURCE_11_REPOS = `11 GitHub repos with 1.5M+ combined stars replace tools you'd otherwise pay $50K+/year for

1. free-for-dev (131k⭐) - hundreds of services with permanent free tiers / http://github.com/ripienaar/free-for-dev
2. public-apis (453k⭐) - 1,500+ free APIs categorized and ready to use / https://github.com/public-apis/public-apis
3. awesome-selfhosted (309k⭐) - replaces Notion, Google Photos, Zapier, and more / https://github.com/awesome-selfhosted/awesome-selfhosted
4. awesome-claude-code (51k⭐) - best Claude Code tips, tricks, and extensions / https://github.com/hesreallyhim/awesome-claude-code
5. anthropics/skills (165k⭐) - official Claude prompts and skills / https://github.com/anthropics/claude-code-skills
6. awesome-mcp-servers (91k⭐) - every MCP server you'll ever need / https://github.com/punkpeye/awesome-mcp-servers
7. awesome-llm-apps (116k⭐) - real AI app examples with source code / https://github.com/Shubhamsaboo/awesome-llm-apps
8. system-prompts-and-models-of-ai-tools (142k⭐) - leaked system prompts from ChatGPT, Claude, Gemini / https://github.com/elder-plinius/system-prompts-and-models-of-ai-tools
9. awesome-codex-skills (15k⭐) - Codex agent skills and recipes / https://github.com/thoddnn/awesome-codex-skills
10. awesome (490k⭐) - the original curated list of lists / https://github.com/sindresorhus/awesome
11. project-based-learning (250k⭐) - build real projects to actually learn / https://github.com/practical-tutorials/project-based-learning`;

describe("M-188 — parseTweetReelCopy com sourceList (trava de nomes)", () => {
  it("caption com TODOS os nomes reais → aceita (nenhum inventado)", () => {
    // Simula legenda que o modelo geraria com todos os nomes corretos da lista
    const sourceList = detectSourceList(REAL_SOURCE_11_REPOS)!;
    const caption =
      "Você pagaria $50K/ano por ferramentas que são 100% gratuitas?\n" +
      "Aqui estão os 11 repos do GitHub que substituem tudo isso:\n" +
      "free-for-dev • public-apis • awesome-selfhosted • awesome-claude-code • " +
      "awesome-mcp-servers • awesome-llm-apps • system-prompts-and-models-of-ai-tools • " +
      "awesome-codex-skills • awesome • project-based-learning\n" +
      "Qual desses você já conhecia?";
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption, hashtags: ["github", "opensource"] }),
      sourceList
    );
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("free-for-dev");
  });

  it("caption com nome inventado pelo modelo → null (trava M-188)", () => {
    const sourceList = detectSourceList(REAL_SOURCE_11_REPOS)!;
    // "awesome-fake-tools" não está na lista da fonte
    const caption =
      "Os melhores repos gratuitos do GitHub!\n" +
      "free-for-dev, public-apis, awesome-fake-tools — tudo grátis!\n" +
      "Qual você vai usar?";
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption, hashtags: ["github"] }),
      sourceList
    );
    expect(copy).toBeNull();
  });

  it("sem sourceList (fonte não é lista) → comportamento inalterado (não valida nomes)", () => {
    // Sem sourceList, parseTweetReelCopy não faz validação de nomes
    const caption =
      "A OpenAI acabou de liberar o Sora de graça.\n" +
      "Sem lista de espera e sem assinatura.\n" +
      "Você vai testar?";
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption, hashtags: ["sora", "openai"] })
      // sem sourceList — segundo argumento ausente
    );
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("Sora");
  });
});

describe("M-188 — buildTweetReelCopyPrompt com lista", () => {
  it("sem lista → prompt NÃO contém instrução MODO LISTA", () => {
    const prompt = buildTweetReelCopyPrompt({
      tweetText: "OpenAI just made Sora free for everyone.",
      phrase: "O Sora ficou de graça.",
    });
    expect(prompt).not.toContain("MODO LISTA ATIVADO");
    expect(prompt).not.toContain("ENTREGUE TODOS");
  });

  it("com lista de 11 repos → prompt contém instrução MODO LISTA e itens", () => {
    const sourceList = detectSourceList(REAL_SOURCE_11_REPOS)!;
    const prompt = buildTweetReelCopyPrompt(
      {
        tweetText: REAL_SOURCE_11_REPOS,
        phrase: "11 repos que valem $50K+/ano — de graça.",
      },
      sourceList
    );
    expect(prompt).toContain("MODO LISTA ATIVADO");
    expect(prompt).toContain("11 item(s)");
    expect(prompt).toContain("free-for-dev");
    expect(prompt).toContain("public-apis");
    expect(prompt).toContain("SOMENTE os nomes abaixo");
  });
});

describe("M-188 — generateTweetReelCopy com o caso real (11 repos)", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = "test-key";
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    // Caminho antigo (sem diretiva M-227): CTA_COMMENT_MODE é default on desde 2026-11-22.
    process.env.CTA_COMMENT_MODE = "off";
  });
  afterEach(() => { delete process.env.CTA_COMMENT_MODE; });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    vi.restoreAllMocks();
  });

  it("caso real: modelo devolve legenda com todos os 11 nomes → aceito", async () => {
    // Mock: o modelo devolve uma legenda com TODOS os nomes da lista
    const captionWithAll =
      "Pague $0 em ferramentas que custariam $50K/ano!\n" +
      "Os 11 repos GitHub com 1.5M+ estrelas:\n" +
      "free-for-dev (serviços gratuitos) • public-apis (1.500+ APIs) • " +
      "awesome-selfhosted (substitui Notion) • awesome-claude-code • " +
      "awesome-mcp-servers • awesome-llm-apps • " +
      "system-prompts-and-models-of-ai-tools • awesome-codex-skills • " +
      "awesome • project-based-learning\n" +
      "Qual desses você já usa?";
    generateContentMock.mockResolvedValue(
      geminiResponse(
        JSON.stringify({ caption: captionWithAll, hashtags: ["github", "opensource"] })
      )
    );
    const copy = await generateTweetReelCopy({
      tweetText: REAL_SOURCE_11_REPOS,
      phrase: "11 repos que valem $50K+/ano — de graça.",
      niche: "inteligência artificial",
    });
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("free-for-dev");
    expect(copy!.caption).toContain("public-apis");
    expect(copy!.caption).toContain("awesome-selfhosted");
    expect(copy!.caption).toContain("awesome");
    expect(copy!.caption).toContain("project-based-learning");
  });

  it("caso real: modelo entrega só 3 destaques (tease-sem-entrega) com nome inventado → null", async () => {
    // Este era o comportamento anterior ao M-188: prometia 11, entregava 3
    // A trava M-188 barra porque "awesome-fake-tools" não está na fonte
    const slopCaption =
      "Pague $0 em ferramentas que custariam mais de $50K por ano!\n" +
      "Uma lista de 11 repositórios GitHub.\n" +
      "Destaques: free-for-dev, public-apis e awesome-fake-tools.\n" +
      "Qual dessas ferramentas você vai experimentar?";
    generateContentMock.mockResolvedValue(
      geminiResponse(
        JSON.stringify({ caption: slopCaption, hashtags: ["github"] })
      )
    );
    const copy = await generateTweetReelCopy({
      tweetText: REAL_SOURCE_11_REPOS,
      phrase: "11 repos gratuitos.",
      niche: "inteligência artificial",
    });
    expect(copy).toBeNull();
  });

  it("fonte não é lista → sourceList não é ativada, comportamento anterior", async () => {
    const tweetText =
      "OpenAI just made Sora free for everyone. No waitlist, no subscription.";
    const captionOk =
      "A OpenAI acabou de liberar o Sora de graça.\nSem lista de espera e sem assinatura.\nVocê vai testar?";
    generateContentMock.mockResolvedValue(
      geminiResponse(
        JSON.stringify({ caption: captionOk, hashtags: ["sora", "openai"] })
      )
    );
    const copy = await generateTweetReelCopy({
      tweetText,
      phrase: "O Sora ficou de graça pra todo mundo.",
      niche: "inteligência artificial",
    });
    expect(copy).not.toBeNull();
    expect(copy!.caption).toContain("Sora");
    // Modo lista NÃO foi ativado — o console.info de M-188 não foi chamado
    expect(console.info).not.toHaveBeenCalled();
  });
});

// M-189b — A LEGENDA-LISTA MORRIA NO PARSER POR TAMANHO. Irmão do M-189: o cap
// de 500 chars mutilava a fonte na ENTRADA; este teto de 600 no parser matava a
// entrega na SAÍDA. Uma lista de 11 itens com descrição passa de 800 chars, e
// parseTweetReelCopy devolvia null — o caller caía no fallback determinístico
// genérico (a assinatura que o fundador viu: hashtags #inteligenciaartificial
// #viral #reels). As DUAS causas estavam empilhadas no mesmo post real.
describe("M-189b — legenda longa sobrevive quando a fonte é LISTA", () => {
  const itensLongos = [
    "free-for-dev (109k) — serviços gratuitos pra quem constrói software",
    "public-apis (398k) — APIs públicas de todas as categorias",
    "awesome-selfhosted (270k) — software livre pra hospedar você mesmo",
    "awesome-claude-code (12k) — comandos e workflows do Claude Code",
    "awesome-mcp-servers (85k) — servidores MCP prontos pra usar",
    "awesome-llm-apps (75k) — apps de LLM com RAG e agentes",
    "system-prompts-and-models-of-ai-tools (98k) — prompts internos vazados",
    "awesome-codex-skills (3k) — skills prontas pro Codex",
    "awesome (415k) — a lista das listas",
    "project-based-learning (250k) — aprenda construindo projetos reais",
  ].join("\n");

  const captionLonga =
    "Você pagaria $50 mil por ano por ferramentas que são 100% gratuitas?\n" +
    "Os 11 repositórios do GitHub que substituem tudo isso:\n" +
    itensLongos +
    "\nQual desses você já conhecia?";

  it("caption de ~800 chars com a lista inteira → ACEITA em modo lista", () => {
    expect(captionLonga.length).toBeGreaterThan(600);
    const sourceList = detectSourceList(REAL_SOURCE_11_REPOS)!;
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption: captionLonga, hashtags: ["github", "opensource"] }),
      sourceList
    );
    expect(copy).not.toBeNull();
    // o ÚLTIMO item precisa estar lá — era o que o teto de 600 comia
    expect(copy!.caption).toContain("project-based-learning");
  });

  it("a MESMA caption longa sem fonte-lista → segue rejeitada (teto de 600 intacto)", () => {
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption: captionLonga, hashtags: ["github"] })
    );
    expect(copy).toBeNull();
  });

  it("modo lista não vira barra livre: acima do limite do Instagram → null", () => {
    const sourceList = detectSourceList(REAL_SOURCE_11_REPOS)!;
    const absurda = "free-for-dev public-apis " + "x".repeat(2400);
    const copy = parseTweetReelCopy(
      JSON.stringify({ caption: absurda, hashtags: ["github"] }),
      sourceList
    );
    expect(copy).toBeNull();
  });
});

// M-227 — diretiva de CTA de comentário (flag CTA_COMMENT_MODE).
import {
  buildTweetReelSystemInstruction,
  resolveTweetReelCtaDirective,
} from "../tweet-reel-copy.js";
import { CLOSED_QUESTION_CTA_DIRECTIVE } from "../formula-guard.js";

describe("M-227 — ctaDirective no tweet-reel", () => {
  const COM_PERGUNTA = "Notícia X.\nVocê usaria isso?";
  const SEM_PERGUNTA = "Notícia seca, sem convite.";

  afterEach(() => {
    delete process.env.CTA_COMMENT_MODE;
  });

  it("flag off: system idêntico (nenhuma diretiva)", () => {
    process.env.CTA_COMMENT_MODE = "off";
    const base = buildTweetReelSystemInstruction(input());
    expect(base).not.toContain("M-227");
    expect(resolveTweetReelCtaDirective(input())).toBeNull();
  });

  it("default ON: sem env, a diretiva de pergunta fechada entra", () => {
    delete process.env.CTA_COMMENT_MODE;
    expect(resolveTweetReelCtaDirective(input())).toBe(CLOSED_QUESTION_CTA_DIRECTIVE);
  });

  it("com flag: inclui a pergunta fechada e proíbe 'o que você acha?'", () => {
    process.env.CTA_COMMENT_MODE = "off";
    const base = buildTweetReelSystemInstruction(input());
    process.env.CTA_COMMENT_MODE = "on";
    const sys = buildTweetReelSystemInstruction(input());
    expect(sys).toBe(`${base}\n\n${CLOSED_QUESTION_CTA_DIRECTIVE}`);
    expect(sys).toContain("pergunta FECHADA");
    expect(sys).toContain("'o que você acha?'");
  });

  it("cota M-201 vence: histórico pede post sem CTA → sem diretiva", () => {
    process.env.CTA_COMMENT_MODE = "on";
    const recentCaptions = Array(9).fill(COM_PERGUNTA).concat([SEM_PERGUNTA]);
    expect(
      resolveTweetReelCtaDirective({ ...input(), recentCaptions })
    ).toBeNull();
  });

  it("ctaDirective explícita é usada (mesmo sem flag)", () => {
    const d = resolveTweetReelCtaDirective({ ...input(), ctaDirective: "FECHE COM X" });
    expect(d).toBe("FECHE COM X");
  });
});
