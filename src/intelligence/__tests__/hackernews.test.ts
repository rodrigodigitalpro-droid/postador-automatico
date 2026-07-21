// src/intelligence/__tests__/hackernews.test.ts
//
// M-168 — manchetes de IA confirmadas do Hacker News: filtro PURO (keywords,
// piso de score, repost velho fora) que alimenta o market-intel com fatos
// verificados. Determinístico e SEM rede.
import { describe, it, expect } from "vitest";
import {
  isAIHeadline,
  looksOldRepost,
  filterAIHeadlines,
} from "../hackernews.js";

describe("isAIHeadline (M-168)", () => {
  it("pega manchetes reais de IA da front page", () => {
    expect(isAIHeadline("Claude Is Not a Compiler")).toBe(true);
    expect(isAIHeadline("China's open-weights AI strategy is winning")).toBe(
      true
    );
    expect(isAIHeadline("Show HN: I built an LLM eval harness")).toBe(true);
    expect(isAIHeadline("Gemini 3.6 Flash")).toBe(true);
    expect(isAIHeadline("OpenAI restructures its safety team")).toBe(true);
  });

  it("NÃO casa 'ai' dentro de palavra (air/said) nem manchete fora do tema", () => {
    expect(isAIHeadline("The air quality crisis in megacities")).toBe(false);
    expect(isAIHeadline("Said the founder: we were wrong about Rust")).toBe(
      false
    );
    expect(isAIHeadline("PostgreSQL 18 released")).toBe(false);
  });
});

describe("looksOldRepost (M-168 — defesa anexa ao M-118)", () => {
  it("marca artigo com ano antigo no título; ano corrente e sem ano passam", () => {
    expect(looksOldRepost("Mythologizing AI (2023)", 2026)).toBe(true);
    expect(looksOldRepost("The bitter lesson (2019)", 2026)).toBe(true);
    expect(looksOldRepost("AI agents in production (2026)", 2026)).toBe(false);
    expect(looksOldRepost("Claude ships new agent mode", 2026)).toBe(false);
  });
});

describe("filterAIHeadlines (M-168)", () => {
  const items = [
    { id: 1, title: "China's open-weights AI strategy", score: 1178, url: "https://ex.com/a" },
    { id: 2, title: "Kimi K3 and Anthropic's unravelling", score: 352, url: "https://ex.com/b" },
    { id: 3, title: "Gemini 3.6 Flash", score: 10, url: "https://ex.com/c" },
    { id: 4, title: "Mythologizing AI (2023)", score: 500, url: "https://ex.com/d" },
    { id: 5, title: "PostgreSQL 18 released", score: 900, url: "https://ex.com/e" },
    { id: 6, title: "Ask HN: is Claude Code worth it?", score: 260 },
    { id: 7, title: "Hiring: ML engineer", score: 400, type: "job", url: "https://ex.com/f" },
  ];

  it("filtra por keyword+score, mata repost velho e job, ordena por score", () => {
    const out = filterAIHeadlines(items, {
      minScore: 150,
      max: 5,
      currentYear: 2026,
    });
    expect(out.map((h) => h.title)).toEqual([
      "China's open-weights AI strategy",
      "Kimi K3 and Anthropic's unravelling",
      "Ask HN: is Claude Code worth it?",
    ]);
  });

  it("post interno sem url ganha hnUrl como fonte; cap max respeitado", () => {
    const out = filterAIHeadlines(items, {
      minScore: 150,
      max: 2,
      currentYear: 2026,
    });
    expect(out).toHaveLength(2);
    const askHn = filterAIHeadlines(items, {
      minScore: 150,
      max: 5,
      currentYear: 2026,
    }).find((h) => h.title.startsWith("Ask HN"));
    expect(askHn?.url).toBeNull();
    expect(askHn?.hnUrl).toBe("https://news.ycombinator.com/item?id=6");
  });

  it("entrada malformada → lista vazia (nunca lança)", () => {
    expect(
      filterAIHeadlines([{}, { id: 9 }, { title: "AI" }] as never, {
        minScore: 1,
        max: 5,
        currentYear: 2026,
      })
    ).toEqual([]);
  });
});
