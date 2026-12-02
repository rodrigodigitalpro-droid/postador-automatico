// src/generation/__tests__/tweet-reel-gancho-leigo.test.ts
//
// Fase 14 (3b) — o GANCHO LEIGO da tela do tweet-reel (flag
// TWEET_REEL_HOOK_STYLE, default descritivo).
//
// Regra travada:
//   • flag no default (e qualquer chamador sem o estilo): o pedido da
//     descoberta (hookPhrasePromptRule) e o da legenda do post
//     (tweet-reel-copy) saem BYTE A BYTE como antes do 3b — impressões
//     digitais capturadas do código de antes, nas mesmas entradas;
//   • o gancho leigo só vale na fila automática da conta do dono;
//   • validateHook (puro): 3 a 8 palavras, número e nome próprio só se
//     estiverem no post ou na fala legendada, listas de jargão e de isca de
//     clique, nunca abrir com "Esse/Essa", nunca "segredo que ninguém conta",
//     detectHardSlopInText; inválido → a frase da descoberta;
//   • a legenda do post pede o gancho na MESMA chamada (2 opções) e o devolve
//     sem validar; gancho ausente ou ilegível não derruba a legenda.
// Sem rede: o SDK do Gemini é mockado.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";

const { generateContentMock, getModelMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  getModelMock: vi.fn(),
}));

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(cfg: unknown) {
      getModelMock(cfg);
      return { generateContent: generateContentMock };
    }
  },
}));

import {
  corrigirAcentosDoGancho,
  escolherGanchoDaTela,
  ganchoLeigoMaxPalavras,
  ganchoLeigoNaMontagem,
  hookPhrasePromptRule,
  tweetReelHookStyle,
  validateHook,
  GANCHO_LEIGO_MAX_PALAVRAS,
  GANCHO_LEIGO_MIN_PALAVRAS,
} from "../tweet-reel-hook.js";
import {
  buildTweetReelCopyPrompt,
  buildTweetReelSystemInstruction,
  ganchoNaTelaAddon,
  generateTweetReelCopyDetailed,
  parseTweetReelCopy,
  resolveTweetReelCtaDirective,
  type TweetReelCopyInput,
} from "../tweet-reel-copy.js";
import { detectSourceList } from "../source-list.js";

const resumo = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

const ORIGINAL = { ...process.env };

beforeEach(() => {
  delete process.env.TWEET_REEL_HOOK_STYLE;
  delete process.env.TWEET_REEL_HOOK_MAX_WORDS;
  delete process.env.CTA_COMMENT_MODE;
  delete process.env.FIRST_LINE_GUARD;
  generateContentMock.mockReset();
  getModelMock.mockReset();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.restoreAllMocks();
});

// ── Flag e escopo ────────────────────────────────────────────────────────────
describe("fase 14 (3b) — flag TWEET_REEL_HOOK_STYLE e escopo", () => {
  it("default descritivo; leigo quando pedido; valor inválido volta ao default com aviso", () => {
    expect(tweetReelHookStyle()).toBe("descritivo");
    process.env.TWEET_REEL_HOOK_STYLE = "leigo";
    expect(tweetReelHookStyle()).toBe("leigo");
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.TWEET_REEL_HOOK_STYLE = "LEIGO";
    expect(tweetReelHookStyle()).toBe("descritivo");
    expect(aviso).toHaveBeenCalled();
  });

  it("o gancho leigo vale só na fila automática do dono, com a flag em leigo", () => {
    expect(ganchoLeigoNaMontagem({ dono: true, manual: false })).toBe(false);
    process.env.TWEET_REEL_HOOK_STYLE = "leigo";
    expect(ganchoLeigoNaMontagem({ dono: true, manual: false })).toBe(true);
    // clique manual do /radar: a frase do humano
    expect(ganchoLeigoNaMontagem({ dono: true, manual: true })).toBe(false);
    // conta de cliente do SaaS: nada muda
    expect(ganchoLeigoNaMontagem({ dono: false, manual: false })).toBe(false);
    expect(ganchoLeigoNaMontagem({ dono: false, manual: true })).toBe(false);
    process.env.TWEET_REEL_HOOK_STYLE = "descritivo";
    expect(ganchoLeigoNaMontagem({ dono: true, manual: false })).toBe(false);
  });

  it("teto do gancho leigo: o de TWEET_REEL_HOOK_MAX_WORDS entre 3 e 8; desligado (0) = 8", () => {
    expect(ganchoLeigoMaxPalavras()).toBe(8);
    expect(ganchoLeigoMaxPalavras(8)).toBe(8);
    expect(ganchoLeigoMaxPalavras(6)).toBe(6);
    expect(ganchoLeigoMaxPalavras(12)).toBe(8);
    expect(ganchoLeigoMaxPalavras(2)).toBe(3);
    expect(ganchoLeigoMaxPalavras(0)).toBe(8);
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "6";
    expect(ganchoLeigoMaxPalavras()).toBe(6);
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "0";
    expect(ganchoLeigoMaxPalavras()).toBe(GANCHO_LEIGO_MAX_PALAVRAS);
  });
});

// ── O pedido de antes, byte a byte ───────────────────────────────────────────
// Capturadas do código de ANTES do 3b (o mesmo arquivo, no commit 591ccee),
// nestas entradas e nestes ambientes. Se o pedido mudar DE PROPÓSITO, troque o
// valor aqui no mesmo commit, dizendo por quê.
const ANTES_DO_3B: Record<string, string> = {
  "sys:0:0": "9711b84f80a30cc2", "prompt:0:0": "b328bcdbd1d987b9",
  "sys:0:1": "9711b84f80a30cc2", "prompt:0:1": "17265742376a0247",
  "sys:0:2": "bc2a64c210db27b2", "prompt:0:2": "dff0e1d7bef74d18",
  "sys:0:3": "d713485411d8a792", "prompt:0:3": "2963bbf99d3d66ae",
  "sys:0:4": "ba080cd1ca71ad34", "prompt:0:4": "146e1fb33502cb7b",
  "sys:1:0": "a8335bf5ff8b5d9c", "prompt:1:0": "b328bcdbd1d987b9",
  "sys:1:1": "a8335bf5ff8b5d9c", "prompt:1:1": "17265742376a0247",
  "sys:1:2": "5c0b64822dfdb57c", "prompt:1:2": "dff0e1d7bef74d18",
  "sys:1:3": "d713485411d8a792", "prompt:1:3": "2963bbf99d3d66ae",
  "sys:1:4": "aed6794cbbb0f569", "prompt:1:4": "146e1fb33502cb7b",
  "sys:2:0": "442ef544ca4ef0ea", "prompt:2:0": "b328bcdbd1d987b9",
  "sys:2:1": "442ef544ca4ef0ea", "prompt:2:1": "17265742376a0247",
  "sys:2:2": "274344d06bd0d291", "prompt:2:2": "dff0e1d7bef74d18",
  "sys:2:3": "5d7badc240400342", "prompt:2:3": "2963bbf99d3d66ae",
  "sys:2:4": "f227e641a6476e3d", "prompt:2:4": "146e1fb33502cb7b",
  "sys:3:0": "b92fa6dc0e668bfe", "prompt:3:0": "b328bcdbd1d987b9",
  "sys:3:1": "b92fa6dc0e668bfe", "prompt:3:1": "17265742376a0247",
  "sys:3:2": "c2ad9a1346eac44f", "prompt:3:2": "dff0e1d7bef74d18",
  "sys:3:3": "5d7badc240400342", "prompt:3:3": "2963bbf99d3d66ae",
  "sys:3:4": "e6dabee5479e0f6a", "prompt:3:4": "146e1fb33502cb7b",
  "parse:0:false": "ae5788a7e14b837b", "parse:0:true": "ae5788a7e14b837b",
  "parse:1:false": "74234e98afe7498f", "parse:1:true": "74234e98afe7498f",
  "parse:2:false": "d92baa3a273a5a6f", "parse:2:true": "d92baa3a273a5a6f",
  "parse:3:false": "74234e98afe7498f", "parse:3:true": "74234e98afe7498f",
  "parse:4:false": "59a6c4d3de19c3bf", "parse:4:true": "59a6c4d3de19c3bf",
  "regra:0": "3a2d92a673523f52", "regra:5": "814bd52fafa8c043",
  "regra:6": "db52e25979be1df8", "regra:8": "5243d8c6d157b9cd",
  "regra:12": "6d4b4ff56ea6ddcc",
};

const LISTA =
  "11 GitHub repos every developer should know:\n1. free-for-dev — free tiers\n2. public-apis — APIs\n3. awesome-selfhosted — self hosted\n4. system-design-primer — design\n5. coding-interview-university — study\n6. developer-roadmap — roadmaps\n7. build-your-own-x — build\n8. the-book-of-secret-knowledge — tools\n9. project-based-learning — projects\n10. awesome-python — python\n11. javascript-algorithms — algorithms";
const ENTRADAS: TweetReelCopyInput[] = [
  {
    tweetText: "OpenAI just made Sora free for everyone. No waitlist, no subscription.",
    phrase: "A OpenAI liberou o Sora de graça pra todo mundo — sem fila.",
    author: "@rowancheung",
    niche: "inteligência artificial",
  },
  { tweetText: "Figure robot folding laundry, fully autonomous.", phrase: "Robô dobra roupa sozinho em casa" },
  {
    tweetText: "Kling 3.0 generates 15-second clips with sound.\n\n[post citado] Kling: new model",
    phrase: "O Kling 3 agora gera vídeos de 15 segundos com som",
    author: "@kling_ai",
    niche: "ia",
    recentCaptions: ["Você usaria isso?\nSalva pra depois.", "O que você acha?", "Olha isso: a IA fez um filme."],
  },
  {
    tweetText: "Google Veo 3 makes 4K video.",
    phrase: "O Veo 3 do Google gera vídeo em 4K",
    ctaDirective: "Feche com uma pergunta de sim ou não.",
  },
  { tweetText: LISTA, phrase: "11 repositórios que todo dev deveria conhecer", author: "@dev", niche: "programação" },
];
const RESPOSTAS = [
  JSON.stringify({ caption: "A OpenAI liberou o Sora de graça.\nSem fila.\nVocê vai testar?", hashtags: ["sora", "openai", "fyp"] }),
  JSON.stringify({ caption: "curta", hashtags: [] }),
  "```json\n" + JSON.stringify({ caption: "O **Sora** ficou grátis pra todo mundo agora.\nSalva.", hashtags: "sora" }) + "\n```",
  JSON.stringify({ caption: "Link na bio pra testar o Sora de graça agora mesmo.", hashtags: ["sora"] }),
  JSON.stringify({ caption: "Robô dobra roupa sozinho.\nVocê teria um?", hashtags: ["figure"], gancho: ["Robô dobra roupa sozinho"] }),
];
const AMBIENTES: Array<Record<string, string>> = [
  {},
  { CTA_COMMENT_MODE: "off" },
  { FIRST_LINE_GUARD: "off" },
  { CTA_COMMENT_MODE: "off", FIRST_LINE_GUARD: "off" },
];

describe("fase 14 (3b) — sem o pedido do gancho, tudo como antes do 3b", () => {
  it("system, prompt e parse da legenda do post e a regra da descoberta batem com as digitais de antes", () => {
    const agora: Record<string, string> = {};
    AMBIENTES.forEach((env, e) => {
      delete process.env.CTA_COMMENT_MODE;
      delete process.env.FIRST_LINE_GUARD;
      Object.assign(process.env, env);
      ENTRADAS.forEach((entrada, i) => {
        const lista = detectSourceList(entrada.tweetText);
        agora[`sys:${e}:${i}`] = resumo(buildTweetReelSystemInstruction(entrada, lista));
        agora[`prompt:${e}:${i}`] = resumo(buildTweetReelCopyPrompt(entrada, lista ?? undefined));
      });
    });
    RESPOSTAS.forEach((raw, r) => {
      for (const comLista of [false, true]) {
        const lista = comLista ? detectSourceList(LISTA) ?? undefined : undefined;
        agora[`parse:${r}:${comLista}`] = resumo(parseTweetReelCopy(raw, lista));
      }
    });
    for (const max of [0, 5, 6, 8, 12]) {
      agora[`regra:${max}`] = resumo(hookPhrasePromptRule(max));
      // o estilo explícito "descritivo" é o mesmo texto
      expect(hookPhrasePromptRule(max, "descritivo")).toBe(hookPhrasePromptRule(max));
    }
    expect(agora).toEqual(ANTES_DO_3B);
  });

  it("a resposta com gancho, lida sem o pedido, não ganha a chave `ganchos`", () => {
    const copy = parseTweetReelCopy(RESPOSTAS[4]);
    expect(copy).toStrictEqual({ caption: "Robô dobra roupa sozinho.\nVocê teria um?", hashtags: ["figure"] });
  });
});

// ── A regra leiga ────────────────────────────────────────────────────────────
describe("fase 14 (3b) — hookPhrasePromptRule leigo (regra 3 do Cérebro Viral)", () => {
  it("pede a frase simples, do que se vê ou do que muda, e proíbe o que a regra proíbe", () => {
    const regra = hookPhrasePromptRule(8, "leigo");
    expect(regra).toContain(`de ${GANCHO_LEIGO_MIN_PALAVRAS} a 8 palavras`);
    expect(regra).toContain("NÃO entende de tecnologia");
    expect(regra).toContain("do que se VÊ");
    expect(regra).toContain("do que MUDA para a pessoa");
    expect(regra).toContain("nome da ferramenta + um número");
    expect(regra).toContain("OU faça uma pergunta");
    expect(regra).toContain("NUNCA comece com 'Esse', 'Essa'");
    expect(regra).toContain("segredo que ninguém conta");
    expect(regra).toContain("NUNCA use jargão");
    expect(regra).toContain("Só fatos do post");
    expect(regra).toContain("Boato continua boato");
    // pedido completo: sem o `alt` e sem a ponta solta da descoberta
    expect(regra).not.toContain("'alt'");
    expect(regra).not.toMatch(/: $/);
    expect(regra).not.toBe(hookPhrasePromptRule(8));
  });

  it("segue o teto da flag (de 3 a 8)", () => {
    expect(hookPhrasePromptRule(6, "leigo")).toContain("de 3 a 6 palavras");
    expect(hookPhrasePromptRule(0, "leigo")).toContain("de 3 a 8 palavras");
    expect(hookPhrasePromptRule(20, "leigo")).toContain("de 3 a 8 palavras");
  });
});

// ── validateHook ─────────────────────────────────────────────────────────────
const FIGURE = { titulo: "Figure robot folding laundry, fully autonomous." };

describe("fase 14 (3b) — validateHook (puro)", () => {
  it.each([
    ["Robô dobra roupa sozinho", FIGURE],
    ["Você deixaria um robô dobrar sua roupa?", FIGURE],
    ["A Figure ensinou o robô a dobrar roupa", FIGURE],
    ["Pare de dobrar roupa: o robô faz", FIGURE],
    ["Está pronto o robô que dobra roupa", FIGURE],
    ["IA dobra roupa sem ajuda", FIGURE],
    ["Kling 3 faz vídeos de 15 segundos", { titulo: "Kling 3.0 generates 15-second clips with sound." }],
    ["O ChatGPT agora fala com você", { titulo: "ChatGPT voice mode is now live for everyone" }],
    ["Vídeo de cinema feito no Higgsfield", { titulo: "@higgsfield_ai drops a new cinema model" }],
    ["O robô novo da OpenAI dobra roupa", { titulo: "OpenAI's new robot folds laundry" }],
    // número e nome só da fala legendada
    ["A Figure ensinou o robô em 2 dias", { titulo: "New robot demo", transcricao: "Ele aprendeu em 2 dias com a Figure." }],
    ["Vídeo com 1.000 robôs dançando", { titulo: "1,000 robots dancing at once" }],
    ["Robô aprende em 1,5 hora", { titulo: "Robot learns the task in 1.5 hours" }],
  ] as const)("aprova: %s", (gancho, fontes) => {
    expect(validateHook(gancho, fontes)).toEqual({ ok: true, gancho });
  });

  it("limpa aspas, espaços e o ponto final antes de aprovar", () => {
    expect(validateHook('  “Robô   dobra roupa sozinho.”  ', FIGURE)).toEqual({
      ok: true,
      gancho: "Robô dobra roupa sozinho",
    });
    // reticências não são ponto final
    expect(validateHook("Robô dobra roupa sozinho…", FIGURE)).toEqual({
      ok: true,
      gancho: "Robô dobra roupa sozinho…",
    });
  });

  it("de 3 a 8 palavras (bordas)", () => {
    expect(validateHook("Robô dobrador", FIGURE)).toEqual({
      ok: false,
      motivo: "2 palavras (o gancho tem de 3 a 8)",
    });
    expect(validateHook("Robô dobra roupa", FIGURE).ok).toBe(true);
    expect(validateHook("O robô dobra a roupa da casa sozinho", FIGURE).ok).toBe(true); // 8
    expect(validateHook("O robô dobra toda a roupa da casa sozinho", FIGURE)).toEqual({
      ok: false,
      motivo: "9 palavras (o gancho tem de 3 a 8)",
    });
    // teto menor vindo da flag
    expect(validateHook("O robô dobra a roupa da casa sozinho", FIGURE, 6).ok).toBe(false);
  });

  it.each([
    ["Esse robô dobra roupa sozinho", 'abre com "Esse"'],
    ["Essa máquina dobra roupa sozinha", 'abre com "Essa"'],
    ["Esses robôs dobram roupa sozinhos", 'abre com "Esses"'],
    ["Este robô dobra roupa sozinho", 'abre com "Este"'],
    ["Esta máquina dobra roupa sozinha", 'abre com "Esta"'],
    ["Isso é um robô dobrando roupa", 'abre com "Isso"'],
    ['"Isso foi feito por IA"', 'abre com "Isso"'],
  ])("nunca abre com demonstrativo: %s", (gancho, motivo) => {
    expect(validateHook(gancho, FIGURE)).toEqual({ ok: false, motivo });
  });

  it("nunca 'segredo que ninguém conta' (nem outro segredo) e nada de abertura-clichê", () => {
    expect(validateHook("O segredo que ninguém conta sobre robôs", FIGURE)).toEqual({
      ok: false,
      motivo: "abertura-clichê",
    });
    expect(validateHook("Robô revela o segredo da roupa dobrada", FIGURE)).toEqual({
      ok: false,
      motivo: "isca de clique (segredo)",
    });
    expect(validateHook("Vocês não vão acreditar nesse robô", FIGURE)).toEqual({
      ok: false,
      motivo: "abertura-clichê",
    });
    // o clichê de abertura da casa só pega "vão"; o "vai" cai na lista de iscas
    expect(validateHook("Você não vai acreditar nesse robô", FIGURE)).toEqual({
      ok: false,
      motivo: "isca de clique (nao vai acreditar)",
    });
  });

  it.each([
    ["Robô chocante dobra roupa sozinho", "chocante"],
    ["Robô dobra roupa e muda tudo", "muda tudo"],
    ["O fim da roupa amassada chegou", "o fim da"],
    ["Robô insano dobra roupa sozinho", "insano"],
    ["Veja isso: robô dobra roupa", "veja isso"],
    ["Robô que revoluciona a lavanderia", "revolucion"],
    ["Atenção: robô dobra roupa sozinho", "atencao"],
    ["Assista até o fim: robô dobra roupa", "ate o fim"],
    // revisão do 3b
    ["Robô incrível dobra roupa sozinho", "incrivel"],
    ["Robôs incríveis dobram roupa sozinhos", "incriveis"],
    ["Inacreditavelmente rápido robô dobra roupa", "inacreditavelmente"],
    ["Robô impressionante dobra roupa sozinho", "impressionante"],
    ["O Photoshop morreu de vez", "morreu"],
  ])("isca de clique: %s", (gancho, trecho) => {
    expect(validateHook(gancho, FIGURE)).toEqual({ ok: false, motivo: `isca de clique (${trecho})` });
  });

  it.each([
    ["Novo LLM faz o robô dobrar roupa", "llm"],
    ["Robô open source dobra roupa sozinho", "open source"],
    ["Robô com código aberto dobra roupa", "codigo aberto"],
    ["Robô bate benchmark de dobrar roupa", "benchmark"],
    ["API nova faz robô dobrar roupa", "api"],
    ["Robô com 7 bilhões de parâmetros", "parametros"],
    ["Robô dobra roupa direto do GitHub", "github"],
    // revisão do 3b: a rodada real aprovou "Conheça o novo modelo aberto da Amazon"
    ["Conheça o novo modelo aberto da Amazon", "modelo aberto"],
    ["Modelos fechados dobram roupa melhor", "modelos fechados"],
    ["Novo modelo de IA dobra roupa", "modelo de ia"],
    ["Escreva prompts melhores para o robô", "prompts"],
    ["Agentes de IA dobram roupa sozinhos", "agentes"],
    ["A AGI vai dobrar sua roupa", "agi"],
  ])("jargão: %s", (gancho, trecho) => {
    expect(validateHook(gancho, { titulo: "Figure robot folding laundry, 7 billion" })).toEqual({
      ok: false,
      motivo: `jargão (${trecho})`,
    });
  });

  it("slop duro (detectHardSlopInText): CTA desonesta e clichê de IA", () => {
    const linkNaBio = validateHook("Robô dobra roupa, link na bio", FIGURE);
    expect(linkNaBio.ok).toBe(false);
    expect(linkNaBio.ok ? "" : linkNaBio.motivo).toMatch(/^slop \(cta:/);
    const cliche = validateHook("Robô que muda o jogo da roupa", FIGURE);
    expect(cliche).toEqual({ ok: false, motivo: "slop (slop:cliche-de-ia)" });
  });

  it("número só se estiver no post ou na fala legendada", () => {
    expect(validateHook("Robô dobra 50 peças de roupa", FIGURE)).toEqual({
      ok: false,
      motivo: "número que não está no post (50)",
    });
    expect(validateHook("Robô dobra 50 peças de roupa", { ...FIGURE, transcricao: "São 50 peças por hora." }).ok).toBe(
      true
    );
    // versão diferente é outro número
    expect(validateHook("O GPT-5 agora dobra roupa", { titulo: "GPT-5.1 folds laundry" })).toEqual({
      ok: false,
      motivo: "número que não está no post (5)",
    });
    // "4K" do gancho precisa do 4 no post
    expect(validateHook("Vídeo em 4K feito por IA", { titulo: "Veo makes HD video" })).toEqual({
      ok: false,
      motivo: "número que não está no post (4)",
    });
  });

  it("nome próprio só se estiver no post ou na fala legendada", () => {
    expect(validateHook("A Tesla ensinou o robô a dobrar roupa", FIGURE)).toEqual({
      ok: false,
      motivo: "nome que não está no post (Tesla)",
    });
    // 1ª palavra com sinal forte de nome também é conferida
    expect(validateHook("ChatGPT agora dobra roupa sozinho", FIGURE)).toEqual({
      ok: false,
      motivo: "nome que não está no post (ChatGPT)",
    });
    expect(validateHook("iPhone dobra roupa sozinho agora", FIGURE)).toEqual({
      ok: false,
      motivo: "nome que não está no post (iPhone)",
    });
    // a fala legendada também vale
    expect(validateHook("A Tesla ensinou o robô a dobrar roupa", { ...FIGURE, transcricao: "Na Tesla ele dobra roupa." }).ok).toBe(true);
    // sigla comum não precisa estar no post
    expect(validateHook("Robô com IA dobra roupa", FIGURE).ok).toBe(true);
  });

  it("marca no começo da frase também é conferida (revisão do 3b: 'Tesla mostra…', 'Gemini cria…')", () => {
    const louca = { titulo: "A robot washing dishes autonomously" };
    const genie = { titulo: "Introducing Genie 4: generate playable worlds from a single image" };
    expect(validateHook("Tesla mostra robô que lava louça", louca)).toEqual({
      ok: false,
      motivo: "nome que não está no post (Tesla)",
    });
    expect(validateHook("Gemini cria mundos jogáveis sozinho", genie)).toEqual({
      ok: false,
      motivo: "nome que não está no post (Gemini)",
    });
    // depois de ":" também é começo de frase
    expect(validateHook("Novidade: Gemini cria mundos jogáveis", genie)).toEqual({
      ok: false,
      motivo: "nome que não está no post (Gemini)",
    });
    expect(validateHook("Amazon lança robô que lava louça", louca)).toEqual({
      ok: false,
      motivo: "nome que não está no post (Amazon)",
    });
    // com a marca no post, passa
    const gemini = { titulo: "Gemini now builds playable worlds from one image" };
    expect(validateHook("Gemini cria mundos jogáveis sozinho", gemini).ok).toBe(true);
    expect(validateHook("Novidade: Gemini cria mundos jogáveis", gemini).ok).toBe(true);
    expect(validateHook("Tesla mostra robô que lava louça", { titulo: "Tesla Optimus washing dishes" }).ok).toBe(true);
    // palavra comum no começo da frase (ou depois de ":") continua livre
    expect(validateHook("Robô lava louça sozinho", louca).ok).toBe(true);
    expect(validateHook("Pare de lavar louça: Robô faz", louca).ok).toBe(true);
  });

  it("a marca que só aparece no @ do autor também é do post (revisão do 3b)", () => {
    const post = { titulo: "Our robot now folds laundry on its own.", autor: "@Figure_robot" };
    expect(validateHook("Figure ensina robô a dobrar roupa", post)).toEqual({
      ok: true,
      gancho: "Figure ensina robô a dobrar roupa",
    });
    expect(validateHook("O robô da Figure dobra roupa sozinho", post).ok).toBe(true);
    // sem o autor, a marca não está no post
    expect(validateHook("Figure ensina robô a dobrar roupa", { titulo: post.titulo })).toEqual({
      ok: false,
      motivo: "nome que não está no post (Figure)",
    });
    // o @ do autor não vale para número
    expect(validateHook("Robô dobra roupa em 2 dias", { titulo: "Robot folds laundry", autor: "@robo_2" })).toEqual({
      ok: false,
      motivo: "número que não está no post (2)",
    });
  });

  it("número por extenso também é conferido (revisão do 3b: 'em dois dias' com o post 'in 5 days')", () => {
    expect(validateHook("Robô aprende a dobrar roupa em dois dias", { titulo: "Robot learns to fold laundry in 5 days" })).toEqual({
      ok: false,
      motivo: "número que não está no post (2)",
    });
    expect(validateHook("Robô aprende em dez minutos", FIGURE)).toEqual({
      ok: false,
      motivo: "número que não está no post (10)",
    });
    expect(validateHook("Robô dobra três peças de roupa", FIGURE)).toEqual({
      ok: false,
      motivo: "número que não está no post (3)",
    });
    // o número do post, em dígito ou por extenso, em inglês ou na fala legendada
    expect(validateHook("Robô aprende em dez minutos", { titulo: "Robot learns in 10 minutes" }).ok).toBe(true);
    expect(validateHook("Robô aprende em dez minutos", { titulo: "Robot learns in ten minutes" }).ok).toBe(true);
    expect(validateHook("Robô aprende em 2 dias", { titulo: "Robot learns in two days" }).ok).toBe(true);
    expect(validateHook("Robô aprende em três dias", { titulo: "New robot", transcricao: "Ele aprendeu em três dias." }).ok).toBe(true);
    // "um"/"uma" são artigo e "milhões" multiplica o número de antes: não contam
    expect(validateHook("Você deixaria um robô dobrar sua roupa?", FIGURE).ok).toBe(true);
    expect(validateHook("Embo capta 110 milhões de dólares", { titulo: "Embo raises $110M for home robots" }).ok).toBe(true);
  });

  it("emoji, arroba, hashtag, link, tudo em maiúsculas e Cada Palavra Maiúscula: recusados", () => {
    expect(validateHook("Robô 🤖 dobra roupa sozinho", FIGURE)).toEqual({
      ok: false,
      motivo: "tem emoji (a fonte do título não desenha)",
    });
    expect(validateHook("Robô dobra roupa sozinho #ia", FIGURE).ok).toBe(false);
    expect(validateHook("Robô do @figure dobra roupa", FIGURE).ok).toBe(false);
    expect(validateHook("Robô dobra roupa: https://x.com/a", FIGURE).ok).toBe(false);
    expect(validateHook("ROBÔ DOBRA ROUPA SOZINHO", FIGURE)).toEqual({ ok: false, motivo: "tudo em maiúsculas" });
    expect(validateHook("Robô Dobra Roupa Sozinho", FIGURE)).toEqual({
      ok: false,
      motivo: "com Cada Palavra Maiúscula",
    });
  });

  it("boato do post não vira fato na tela (02/12/2026: 'If the RSA rumors are true…')", () => {
    const rsa = {
      titulo:
        "Scott Aaronson warned four weeks ago that AI could break widely used cryptography within a year or two. If the RSA rumors are true, it took weeks, not years. [post citado] If this rumors are true, it would explain why OpenAI and Anthropic are holding back their latest models",
    };
    // a 1ª opção real do Gemini afirmava o boato
    expect(validateHook("OpenAI ou Anthropic quebraram o RSA", rsa)).toEqual({
      ok: false,
      motivo: "o post fala em boato e o gancho afirma como fato",
    });
    // a 2ª opção real mantinha a dúvida
    expect(validateHook("IA pode quebrar a criptografia RSA", rsa).ok).toBe(true);
    expect(validateHook("A IA já quebrou o RSA?", rsa).ok).toBe(true);
    expect(validateHook("Boato: IA quebrou o RSA", rsa).ok).toBe(true);
    // outros jeitos de o post dizer que é boato
    for (const titulo of [
      "Reportedly, Apple is testing a home robot",
      "Apple allegedly tests a home robot",
      "If this is true, Apple has a home robot",
      "Rumor: Apple tests a home robot",
      "Dizem que a Apple testa um robô; se for verdade, muda a casa",
    ]) {
      expect(validateHook("Apple testa robô para casa", { titulo }).ok, titulo).toBe(false);
      expect(validateHook("Apple pode ter um robô para casa", { titulo }).ok, titulo).toBe(true);
    }
    // post sem boato: o gancho afirmativo passa
    expect(validateHook("Apple testa robô para casa", { titulo: "Apple tests a home robot" }).ok).toBe(true);
  });

  it("devolve os acentos que o modelo tirou (02/12/2026: 'faz video em 4K', 'Crie videos')", () => {
    const seedance = { titulo: "Seedance 2.5 now makes native 4K video in @capcutapp Video Studio. Up to 30 seconds per shot." };
    expect(validateHook("Seedance 2.5 faz video em 4K no CapCut", seedance)).toEqual({
      ok: true,
      gancho: "Seedance 2.5 faz vídeo em 4K no CapCut",
    });
    expect(validateHook("Crie videos de 30 segundos no CapCut", seedance)).toEqual({
      ok: true,
      gancho: "Crie vídeos de 30 segundos no CapCut",
    });
  });

  it("vazio, nulo ou só aspas: recusado", () => {
    expect(validateHook("", FIGURE)).toEqual({ ok: false, motivo: "vazio" });
    expect(validateHook(null, FIGURE)).toEqual({ ok: false, motivo: "vazio" });
    expect(validateHook('""', FIGURE)).toEqual({ ok: false, motivo: "vazio" });
    expect(validateHook("Robô dobra roupa sozinho", { titulo: null }).ok).toBe(true);
  });
});

describe("fase 14 (3b) — corrigirAcentosDoGancho (puro)", () => {
  it.each([
    ["faz video em 4K", "faz vídeo em 4K"],
    ["Voce deixaria um robo cuidar da casa?", "Você deixaria um robô cuidar da casa?"],
    ["Nao e magica: e fisica", "Não e mágica: e física"],
    ["Criacao de videos com IA", "Criação de vídeos com IA"],
    ["Nova versao gera animacoes", "Nova versão gera animações"],
    ["A acao do robo", "A ação do robô"],
    ["Robo sao 110 milhoes de dolares", "Robô são 110 milhões de dólares"],
  ])("%s → %s", (antes, depois) => {
    expect(corrigirAcentosDoGancho(antes)).toBe(depois);
  });

  it("não mexe no que tem forma válida sem acento, em nome no meio da frase nem em caixa alta", () => {
    // "esta", "e", "publico" e "numero" existem sem acento
    expect(corrigirAcentosDoGancho("esta e a casa que publico")).toBe("esta e a casa que publico");
    // "Video" no meio da frase pode ser nome de produto
    expect(corrigirAcentosDoGancho("Novo CapCut Video Studio faz video")).toBe("Novo CapCut Video Studio faz vídeo");
    expect(corrigirAcentosDoGancho("ROBO DOBRA ROUPA")).toBe("ROBO DOBRA ROUPA");
    // texto já acentuado fica igual
    expect(corrigirAcentosDoGancho("Você já viu um robô assim?")).toBe("Você já viu um robô assim?");
  });

  it("não acentua verbo comum, palavra de fora nem chave do protótipo (revisão do 3b)", () => {
    expect(corrigirAcentosDoGancho("Eu pratico com IA")).toBe("Eu pratico com IA");
    expect(corrigirAcentosDoGancho("Pratico inglês com o robo")).toBe("Pratico inglês com o robô");
    expect(corrigirAcentosDoGancho("eu anuncio o robo")).toBe("eu anuncio o robô");
    expect(corrigirAcentosDoGancho("ele maquina e musica")).toBe("ele maquina e musica");
    expect(corrigirAcentosDoGancho("Cacao vira chocolate com IA")).toBe("Cacao vira chocolate com IA");
    expect(corrigirAcentosDoGancho("o macao do robo")).toBe("o macao do robô");
    expect(corrigirAcentosDoGancho("constructor de robo")).toBe("constructor de robô");
    // os plurais e o "-ção" seguem corrigidos
    expect(corrigirAcentosDoGancho("Robo faz musicas e maquinas")).toBe("Robô faz músicas e máquinas");
    expect(corrigirAcentosDoGancho("nacao e visao")).toBe("nação e visão");
  });
});

// ── A escolha da tela ────────────────────────────────────────────────────────
describe("fase 14 (3b) — escolherGanchoDaTela", () => {
  const DESCOBERTA = "Robô humanoide dobra roupa sozinho em demonstração ao vivo";

  it("a 1ª opção que passa vai para a tela", () => {
    const escolha = escolherGanchoDaTela({
      opcoes: ["Esse robô dobra roupa sozinho", "Robô dobra roupa sozinho"],
      fraseDaDescoberta: DESCOBERTA,
      fontes: FIGURE,
    });
    expect(escolha).toEqual({
      frase: "Robô dobra roupa sozinho",
      origem: "leigo",
      recusas: ['"Esse robô dobra roupa sozinho": abre com "Esse"'],
    });
  });

  it("nenhuma passa: a frase da descoberta, com o motivo de cada recusa", () => {
    const escolha = escolherGanchoDaTela({
      opcoes: ["Robô chocante dobra roupa", "A Tesla dobra roupa sozinha"],
      fraseDaDescoberta: DESCOBERTA,
      fontes: FIGURE,
    });
    expect(escolha.frase).toBe(DESCOBERTA);
    expect(escolha.origem).toBe("descoberta");
    expect(escolha.recusas).toEqual([
      '"Robô chocante dobra roupa": isca de clique (chocante)',
      '"A Tesla dobra roupa sozinha": nome que não está no post (Tesla)',
    ]);
  });

  it("sem opções (a legenda do post falhou ou não trouxe gancho): a frase da descoberta", () => {
    expect(escolherGanchoDaTela({ opcoes: [], fraseDaDescoberta: DESCOBERTA, fontes: FIGURE })).toEqual({
      frase: DESCOBERTA,
      origem: "descoberta",
      recusas: ["a legenda do post não trouxe gancho"],
    });
  });

  it("respeita o teto de palavras recebido", () => {
    const escolha = escolherGanchoDaTela({
      opcoes: ["O robô dobra a roupa da casa sozinho"],
      fraseDaDescoberta: DESCOBERTA,
      fontes: FIGURE,
      maxPalavras: 6,
    });
    expect(escolha.origem).toBe("descoberta");
  });
});

// ── A legenda do post com o pedido do gancho ─────────────────────────────────
const ENTRADA_FIGURE: TweetReelCopyInput = {
  tweetText: "Figure robot folding laundry, fully autonomous.",
  phrase: "Robô humanoide dobra roupa sozinho em demonstração ao vivo",
  author: "@Figure_robot",
  niche: "inteligência artificial",
};
const CAPTION = "A Figure mostrou o robô dobrando roupa sozinho.\nSem ajuda humana.\nVocê teria um em casa?";

describe("fase 14 (3b) — tweet-reel-copy com o pedido do gancho da tela", () => {
  it("o pedido entra por ÚLTIMO no system; o resto fica igual", () => {
    const sem = buildTweetReelSystemInstruction(ENTRADA_FIGURE);
    const com = buildTweetReelSystemInstruction({ ...ENTRADA_FIGURE, ganchoNaTela: { maxPalavras: 8 } });
    expect(com).toBe(`${sem}\n\n${ganchoNaTelaAddon(8)}`);
    // o prompt do usuário não muda
    expect(buildTweetReelCopyPrompt({ ...ENTRADA_FIGURE, ganchoNaTela: { maxPalavras: 8 } })).toBe(
      buildTweetReelCopyPrompt(ENTRADA_FIGURE)
    );
    // nem a diretiva de CTA
    expect(resolveTweetReelCtaDirective({ ...ENTRADA_FIGURE, ganchoNaTela: { maxPalavras: 8 } })).toBe(
      resolveTweetReelCtaDirective(ENTRADA_FIGURE)
    );
  });

  it("o pedido traz a regra leiga, 2 opções e o formato com 'gancho'", () => {
    const addon = ganchoNaTelaAddon(6);
    expect(addon).toContain(hookPhrasePromptRule(6, "leigo"));
    expect(addon).toContain("Dê 2 opções em 'gancho'");
    expect(addon).toContain('"gancho":["<opção 1>","<opção 2>"]');
    expect(addon).toContain("sem emoji");
  });

  it("parse com o pedido: lê a lista, o texto solto, limpa markdown e ignora o que não serve", () => {
    const lista = parseTweetReelCopy(
      JSON.stringify({ caption: CAPTION, hashtags: ["figure"], gancho: ["Robô dobra roupa sozinho", "**Você teria um robô em casa?**"] }),
      undefined,
      { ganchos: true }
    );
    expect(lista).toEqual({
      caption: CAPTION,
      hashtags: ["figure"],
      ganchos: ["Robô dobra roupa sozinho", "Você teria um robô em casa?"],
    });
    const solto = parseTweetReelCopy(
      JSON.stringify({ caption: CAPTION, hashtags: [], gancho: "Robô dobra roupa sozinho" }),
      undefined,
      { ganchos: true }
    );
    expect(solto?.ganchos).toEqual(["Robô dobra roupa sozinho"]);
    const lixo = parseTweetReelCopy(
      JSON.stringify({ caption: CAPTION, gancho: [1, null, "", "x".repeat(121), "a", "b", "c", "d"] }),
      undefined,
      { ganchos: true }
    );
    expect(lixo?.ganchos).toEqual(["a", "b", "c"]);
  });

  it("gancho ausente ou ilegível não derruba a legenda do post", () => {
    const semGancho = parseTweetReelCopy(JSON.stringify({ caption: CAPTION, hashtags: ["figure"] }), undefined, {
      ganchos: true,
    });
    expect(semGancho).toEqual({ caption: CAPTION, hashtags: ["figure"], ganchos: [] });
    const objeto = parseTweetReelCopy(JSON.stringify({ caption: CAPTION, gancho: { a: 1 } }), undefined, {
      ganchos: true,
    });
    expect(objeto?.caption).toBe(CAPTION);
    expect(objeto?.ganchos).toEqual([]);
    // legenda fora do contrato continua null, com ou sem gancho
    expect(parseTweetReelCopy(JSON.stringify({ caption: "curta", gancho: ["Robô dobra roupa sozinho"] }), undefined, { ganchos: true })).toBeNull();
  });

  it("generateTweetReelCopyDetailed: UMA chamada, com o pedido no system, e as opções de volta", async () => {
    process.env.GEMINI_API_KEY = "chave-de-teste";
    generateContentMock.mockResolvedValue({
      response: {
        text: () =>
          JSON.stringify({
            caption: CAPTION,
            hashtags: ["figure", "robos"],
            gancho: ["Robô dobra roupa sozinho", "Você teria um robô em casa?"],
          }),
      },
    });
    const r = await generateTweetReelCopyDetailed({ ...ENTRADA_FIGURE, ganchoNaTela: { maxPalavras: 8 } });
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    const cfg = getModelMock.mock.calls[0][0] as { systemInstruction: string };
    expect(cfg.systemInstruction.endsWith(ganchoNaTelaAddon(8))).toBe(true);
    expect(r.copy?.ganchos).toEqual(["Robô dobra roupa sozinho", "Você teria um robô em casa?"]);
  });

  it("generateTweetReelCopyDetailed sem o pedido: o system de antes e a copy sem `ganchos`", async () => {
    process.env.GEMINI_API_KEY = "chave-de-teste";
    generateContentMock.mockResolvedValue({
      response: {
        text: () => JSON.stringify({ caption: CAPTION, hashtags: ["figure"], gancho: ["Robô dobra roupa sozinho"] }),
      },
    });
    const r = await generateTweetReelCopyDetailed(ENTRADA_FIGURE);
    const cfg = getModelMock.mock.calls[0][0] as { systemInstruction: string };
    expect(cfg.systemInstruction).toBe(buildTweetReelSystemInstruction(ENTRADA_FIGURE));
    expect(cfg.systemInstruction).not.toContain("GANCHO DA TELA");
    expect(r.copy).toStrictEqual({ caption: CAPTION, hashtags: ["figure"] });
  });
});
