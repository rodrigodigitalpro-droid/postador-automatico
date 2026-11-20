// M-234 — primeira linha da legenda prende sozinha (≤ 125 caracteres antes
// do "... mais"). Legendas reais pt-BR do tweet-reel.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  FIRST_LINE_MAX_CHARS,
  FIRST_LINE_PROMPT_RULE,
  extractFirstLine,
  firstLineGuardEnabled,
  firstLineIssue,
  repairFirstLine,
} from "../first-line-guard.js";
import { composeTweetReelCaption } from "../../media/tweet-reel-caption.js";
import { buildTweetReelSystemInstruction } from "../tweet-reel-copy.js";
import { buildRefineSystemPrompt, buildSystemPrompt } from "../build-prompt.js";

const cp = (s: string) => Array.from(s).length;

const CURTA =
  "A OpenAI liberou o Sora 2 de graça no Brasil por tempo limitado.\n\n" +
  "O app gera vídeo com áudio sincronizado a partir de um texto.\n\nClaude ou Sora pra isso?";

const LONGA =
  "O Google acabou de lançar o Veo 3.1 dentro do Gemini e agora qualquer pessoa gera vídeos de oito segundos com áudio, diálogo e efeitos sonoros sincronizados direto do celular.\n\n" +
  "Você pagaria por isso: sim ou não?";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("firstLineIssue (M-234)", () => {
  it("legenda curta e específica passa", () => {
    expect(firstLineIssue(CURTA)).toBeNull();
  });

  it("primeira linha longa demais é detectada com o tamanho", () => {
    const r = firstLineIssue(LONGA);
    expect(r?.kind).toBe("too_long");
    expect(r!.length).toBeGreaterThan(FIRST_LINE_MAX_CHARS);
  });

  it("exatamente 125 caracteres ainda passa", () => {
    const linha = "a".repeat(FIRST_LINE_MAX_CHARS - 6) + " fato.";
    expect(cp(linha)).toBe(FIRST_LINE_MAX_CHARS);
    expect(firstLineIssue(linha)).toBeNull();
  });

  it("primeira linha vazia (legenda abrindo com quebra) é detectada", () => {
    expect(firstLineIssue("\nA Meta lançou o Llama 4.")?.kind).toBe("empty");
    expect(firstLineIssue("")?.kind).toBe("empty");
  });

  it("só hashtag e só emoji são detectados", () => {
    expect(firstLineIssue("#sora #openai\nO app chegou.")?.kind).toBe("hashtag_only");
    expect(firstLineIssue("🚀🔥\nO app chegou.")?.kind).toBe("emoji_only");
  });

  it("abertura genérica reutiliza os detectores de clichê/muleta", () => {
    expect(firstLineIssue("Vamos falar sobre o novo Gemini.\nEle chegou.")?.kind).toBe(
      "generic"
    );
    expect(firstLineIssue("Prepare-se: a nova atualização do ChatGPT chegou.")?.kind).toBe(
      "generic"
    );
  });

  it("extractFirstLine não pula linha em branco do topo", () => {
    expect(extractFirstLine("\nTexto")).toBe("");
    expect(extractFirstLine("  Texto  \r\nresto")).toBe("Texto");
  });
});

describe("repairFirstLine (M-234)", () => {
  it("legenda curta volta byte a byte", () => {
    expect(repairFirstLine(CURTA)).toBe(CURTA);
  });

  it("longa é quebrada na última pontuação antes de 125, sem cortar palavra", () => {
    const out = repairFirstLine(LONGA);
    const [primeira, segunda] = out.split("\n");
    expect(cp(primeira)).toBeLessThanOrEqual(FIRST_LINE_MAX_CHARS);
    expect(primeira).toBe(
      "O Google acabou de lançar o Veo 3.1 dentro do Gemini e agora qualquer pessoa gera vídeos de oito segundos com áudio,"
    );
    expect(segunda).toBe("diálogo e efeitos sonoros sincronizados direto do celular.");
    // Conteúdo igual: só um espaço virou quebra de linha.
    expect(out.replace(/\s+/g, " ")).toBe(LONGA.replace(/\s+/g, " "));
    expect(firstLineIssue(out)).toBeNull();
  });

  it("prefere fim de frase a vírgula", () => {
    const legenda =
      "A Anthropic lançou o Claude Opus com janela de um milhão de tokens. Ele lê um repositório inteiro, os testes e a documentação de uma vez só.";
    const [primeira, segunda] = repairFirstLine(legenda).split("\n");
    expect(primeira).toBe(
      "A Anthropic lançou o Claude Opus com janela de um milhão de tokens."
    );
    expect(segunda).toBe(
      "Ele lê um repositório inteiro, os testes e a documentação de uma vez só."
    );
  });

  it("sem pontuação, quebra no último espaço — nunca no meio da palavra", () => {
    const palavras = "inteligência artificial generativa ".repeat(6).trim();
    const out = repairFirstLine(palavras);
    const [primeira, segunda] = out.split("\n");
    expect(cp(primeira)).toBeLessThanOrEqual(FIRST_LINE_MAX_CHARS);
    const vocab = new Set(["inteligência", "artificial", "generativa"]);
    for (const w of `${primeira} ${segunda}`.split(" ")) expect(vocab.has(w)).toBe(true);
  });

  it("sem espaço antes do limite (token gigante) devolve como veio", () => {
    const token = "x".repeat(200);
    expect(repairFirstLine(token)).toBe(token);
  });

  it("emoji conta como 1 caractere e não é partido", () => {
    const linha = "🎬 " + "palavra ".repeat(20).trim();
    const out = repairFirstLine(linha);
    expect(out.startsWith("🎬 ")).toBe(true);
    expect(cp(out.split("\n")[0])).toBeLessThanOrEqual(FIRST_LINE_MAX_CHARS);
  });
});

describe("integração (M-234)", () => {
  const credit = {
    phrase: "O vídeo que o Google não queria que você visse.",
    author: "@googledeepmind",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/googledeepmind/status/1",
  };

  it("composeTweetReelCaption quebra a 1ª linha longa da copy gerada e mantém o crédito", () => {
    const out = composeTweetReelCaption({ caption: LONGA }, credit);
    expect(cp(extractFirstLine(out))).toBeLessThanOrEqual(FIRST_LINE_MAX_CHARS);
    expect(out).toContain("Fonte original: https://x.com/googledeepmind/status/1");
  });

  it("composeTweetReelCaption com legenda curta fica igual ao de antes", () => {
    vi.stubEnv("FIRST_LINE_GUARD", "off");
    const antes = composeTweetReelCaption({ caption: CURTA }, credit);
    vi.unstubAllEnvs();
    expect(composeTweetReelCaption({ caption: CURTA }, credit)).toBe(antes);
  });

  it("FIRST_LINE_GUARD=off desliga o reparo e a regra nos prompts", () => {
    vi.stubEnv("FIRST_LINE_GUARD", "off");
    expect(firstLineGuardEnabled()).toBe(false);
    const out = composeTweetReelCaption({ caption: LONGA }, credit);
    expect(extractFirstLine(out)).toBe(extractFirstLine(LONGA));
    const sys = buildTweetReelSystemInstruction({ tweetText: "t", phrase: "p" });
    expect(sys).not.toContain("M-234");
  });

  it("flag default on: a regra entra no system do tweet-reel e nos prompts de geração/refino", () => {
    expect(firstLineGuardEnabled()).toBe(true);
    expect(buildTweetReelSystemInstruction({ tweetText: "t", phrase: "p" })).toContain(
      FIRST_LINE_PROMPT_RULE
    );
    const client = { idioma: "pt-BR", tom: "casual", nicho: "IA" } as never;
    expect(buildSystemPrompt(client)).toContain(FIRST_LINE_PROMPT_RULE);
    expect(buildRefineSystemPrompt(client)).toContain(FIRST_LINE_PROMPT_RULE);
    expect(FIRST_LINE_PROMPT_RULE).toContain("125");
  });
});
