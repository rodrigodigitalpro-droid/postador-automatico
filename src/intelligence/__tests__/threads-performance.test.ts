// M-135 — testes do loop de engajamento do texto do Threads (funções PURAS:
// ranking vencedores/perdedores + formatação do bloco de prompt).
import { describe, it, expect } from "vitest";
import {
  pickThreadsWinnersAndLosers,
  formatThreadsPerformanceForPrompt,
  captionOverlap,
  findNearClonedWinner,
  type ThreadsTextPerfPost,
} from "../threads-performance.js";

const post = (caption: string, engagementRate: number): ThreadsTextPerfPost => ({
  caption,
  engagementRate,
});

describe("pickThreadsWinnersAndLosers (M-135)", () => {
  it("separa top-3 vencedores e bottom-2 perdedores por engagement rate", () => {
    const posts = [
      post("a", 0.01),
      post("b", 0.05),
      post("c", 0.02),
      post("d", 0.09),
      post("e", 0.001),
      post("f", 0.03),
    ];
    const split = pickThreadsWinnersAndLosers(posts)!;
    expect(split.winners.map((p) => p.caption)).toEqual(["d", "b", "f"]);
    // pior primeiro (ordem de leitura do bloco).
    expect(split.losers.map((p) => p.caption)).toEqual(["e", "a"]);
  });

  it("amostra insuficiente (< 5) → null (sinal fraco não vira instrução)", () => {
    const posts = [post("a", 0.1), post("b", 0.2), post("c", 0.3), post("d", 0.4)];
    expect(pickThreadsWinnersAndLosers(posts)).toBeNull();
    expect(pickThreadsWinnersAndLosers([])).toBeNull();
  });

  it("na amostra mínima (5), vencedores e perdedores NUNCA se sobrepõem", () => {
    const posts = [
      post("a", 0.05),
      post("b", 0.04),
      post("c", 0.03),
      post("d", 0.02),
      post("e", 0.01),
    ];
    const split = pickThreadsWinnersAndLosers(posts)!;
    const winners = new Set(split.winners.map((p) => p.caption));
    expect(split.losers.every((p) => !winners.has(p.caption))).toBe(true);
    expect(split.winners.map((p) => p.caption)).toEqual(["a", "b", "c"]);
    expect(split.losers.map((p) => p.caption)).toEqual(["e", "d"]);
  });

  it("ignora caption vazia e rate não-finito (não contam pra amostra)", () => {
    const posts = [
      post("", 0.9), // vazia — fora
      post("a", Number.NaN), // NaN — fora
      post("b", 0.05),
      post("c", 0.04),
      post("d", 0.03),
      post("e", 0.02),
    ];
    // Só 4 utilizáveis → abaixo da amostra mínima.
    expect(pickThreadsWinnersAndLosers(posts)).toBeNull();
  });

  it("rate 0 é sinal VÁLIDO (post que morreu ensina tanto quanto o que voou)", () => {
    const posts = [
      post("a", 0.05),
      post("b", 0.04),
      post("c", 0.03),
      post("d", 0.02),
      post("morto", 0),
    ];
    const split = pickThreadsWinnersAndLosers(posts)!;
    expect(split.losers[0].caption).toBe("morto");
  });

  // ── review M-135 — guarda de VARIÂNCIA (caso real do cold-start) ──

  it("empate TOTAL (conta nova, tudo 0.0) → null: o ranking seria artefato da ordem", () => {
    const posts = ["a", "b", "c", "d", "e"].map((c) => post(c, 0));
    expect(pickThreadsWinnersAndLosers(posts)).toBeNull();
  });

  it("empate na FRONTEIRA (pior vencedor == melhor perdedor) → null (sem separação real)", () => {
    const posts = [
      post("a", 0.05),
      post("b", 0.03),
      post("c", 0.03),
      post("d", 0.03),
      post("e", 0.01),
    ];
    // winners = [a, ?, ?] com fronteira 0.03; losers incluem outro 0.03 → ruído.
    expect(pickThreadsWinnersAndLosers(posts)).toBeNull();
  });

  it("opts.minSample abaixo do piso é IGNORADO (winners e losers nunca se sobrepõem)", () => {
    const posts = [post("a", 0.05), post("b", 0.03), post("c", 0.01)];
    expect(pickThreadsWinnersAndLosers(posts, { minSample: 3 })).toBeNull();
  });
});

// ── review M-135 — guarda ANTI-CLONE determinística ──
describe("captionOverlap / findNearClonedWinner (M-135)", () => {
  it("texto idêntico (mesmo com pontuação/acentos diferentes) → overlap 1", () => {
    expect(
      captionOverlap(
        "O Gemini 3 quebrou o mercado, e ninguém tá falando disso!",
        "o gemini 3 quebrou o mercado e ninguem ta falando disso"
      )
    ).toBe(1);
  });

  it("textos sobre temas diferentes → overlap baixo", () => {
    const a = "O Gemini 3 quebrou o mercado de vídeo por IA.";
    const b = "Todo mundo diz que prompt engineering morreu — e tá errado.";
    expect(captionOverlap(a, b)).toBeLessThan(0.2);
  });

  it("quase-clone de vencedor é detectado; texto original passa", () => {
    const winner =
      "O Sora ficou grátis pra todo mundo.\nSem fila, sem assinatura.\nVocê vai testar ou vai ficar de fora?";
    const clone =
      "O Sora ficou grátis pra todo mundo. Sem fila e sem assinatura. Você vai testar ou ficar de fora?";
    const original =
      "Anthropic liberou o Claude com contexto de 10 milhões de tokens. Quem depende de RAG tá nervoso agora.";
    expect(findNearClonedWinner(clone, [winner])).toBe(winner);
    expect(findNearClonedWinner(original, [winner])).toBeNull();
  });

  it("lista de vencedores vazia / texto vazio → null (nunca lança)", () => {
    expect(findNearClonedWinner("qualquer texto aqui", [])).toBeNull();
    expect(findNearClonedWinner("", ["vencedor de exemplo com texto"])).toBeNull();
  });
});

describe("formatThreadsPerformanceForPrompt (M-135)", () => {
  const split = {
    winners: [
      post("O Gemini 3 quebrou o mercado.\nE ninguém tá falando disso.", 0.042),
      post("IA não vai roubar seu emprego.", 0.031),
    ],
    losers: [post("Reflexão do dia sobre tecnologia.", 0.002)],
  };

  it("emite o bloco <threads_performance> com taxas e exemplos em 1 linha", () => {
    const block = formatThreadsPerformanceForPrompt(split);
    expect(block).toContain("<threads_performance>");
    expect(block).toContain("</threads_performance>");
    expect(block).toContain("(4.2%)");
    expect(block).toContain("(0.2%)");
    // quebra de linha do post vira " / " (exemplo compacto de 1 linha).
    expect(block).toContain("O Gemini 3 quebrou o mercado. / E ninguém tá falando disso.");
  });

  it("manda aprender o PADRÃO e proíbe copiar texto/tema", () => {
    const block = formatThreadsPerformanceForPrompt(split);
    expect(block).toMatch(/learn the PATTERN/i);
    expect(block).toMatch(/NEVER copy/i);
    // A regra de diversidade do <recent_content> segue valendo por cima.
    expect(block).toContain("recent_content");
  });

  it("trunca exemplo longo no teto (post de 500 chars não incha o prompt)", () => {
    const long = formatThreadsPerformanceForPrompt({
      winners: [post("x".repeat(500), 0.05)],
      losers: [post("curto", 0.001)],
    });
    const line = long.split("\n").find((l) => l.startsWith("1. (5.0%)"))!;
    expect(line.length).toBeLessThan(220);
    expect(line).toContain("…");
  });
});
