// src/generation/__tests__/source-list.test.ts
//
// M-188 — testes do detector de fonte-lista (detectSourceList) e do formatador
// de prompt (formatSourceListForPrompt).
//
// CASO REAL usado como fixture: tweet de @unicodef1wn com 11 GitHub repos.
// O detector DEVE encontrar 11 itens com os nomes corretos.
// Fonte sem lista → null (comportamento atual inalterado).
import { describe, it, expect } from "vitest";
import {
  detectSourceList,
  formatSourceListForPrompt,
} from "../source-list.js";

// ─── Fixture: caso real M-188 ──────────────────────────────────────────────────
// Texto completo da fonte (tweet de @unicodef1wn, confirmado pelo fundador).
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

// ─── Testes do detector ────────────────────────────────────────────────────────

describe("detectSourceList — caso real M-188 (11 repos)", () => {
  it("detecta 11 itens com announcedCount = 11", () => {
    const result = detectSourceList(REAL_SOURCE_11_REPOS);
    expect(result).not.toBeNull();
    expect(result!.announcedCount).toBe(11);
    expect(result!.items).toHaveLength(11);
  });

  it("extrai o nome correto de cada item (os 11 repos)", () => {
    const result = detectSourceList(REAL_SOURCE_11_REPOS);
    const names = result!.items.map((i) => i.name);
    expect(names).toContain("free-for-dev");
    expect(names).toContain("public-apis");
    expect(names).toContain("awesome-selfhosted");
    expect(names).toContain("awesome-claude-code");
    expect(names).toContain("awesome-mcp-servers");
    expect(names).toContain("awesome-llm-apps");
    expect(names).toContain("system-prompts-and-models-of-ai-tools");
    expect(names).toContain("awesome-codex-skills");
    expect(names).toContain("awesome");
    expect(names).toContain("project-based-learning");
    // item 5 ("anthropics/skills") tem barra — o nome extraído pode variar,
    // mas deve aparecer como identificador
    expect(names.some((n) => n.includes("skills") || n.includes("anthropics"))).toBe(true);
  });

  it("extrai o highlight (estrelas) do item 1", () => {
    const result = detectSourceList(REAL_SOURCE_11_REPOS);
    const item1 = result!.items.find((i) => i.name === "free-for-dev");
    expect(item1).toBeDefined();
    expect(item1!.highlight).toBeDefined();
    expect(item1!.highlight).toMatch(/131/);
  });

  it("extrai URLs da fonte (não da IA) para cada item", () => {
    const result = detectSourceList(REAL_SOURCE_11_REPOS);
    // A maioria dos itens tem URL — verifica ao menos alguns
    const urls = result!.items.map((i) => i.url).filter(Boolean);
    expect(urls.length).toBeGreaterThanOrEqual(9);
    expect(urls[0]).toMatch(/^https?:\/\//);
    // URLs vêm do texto da fonte, nunca da IA
    expect(urls.some((u) => u?.includes("github.com"))).toBe(true);
  });
});

describe("detectSourceList — fontes que NÃO são lista (comportamento atual inalterado)", () => {
  it("tweet simples sem numeração → null", () => {
    const tweet =
      "OpenAI just made Sora free for everyone. No waitlist, no subscription.";
    expect(detectSourceList(tweet)).toBeNull();
  });

  it("texto com apenas 1 item numerado → null (abaixo do mínimo)", () => {
    const tweet = "Minha dica do dia:\n1. Use o Gemini pra escrever prompts.";
    expect(detectSourceList(tweet)).toBeNull();
  });

  it("texto vazio → null (nunca lança)", () => {
    expect(detectSourceList("")).toBeNull();
    expect(detectSourceList("   ")).toBeNull();
  });

  it("texto null/undefined → null (nunca lança)", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(detectSourceList(null as any)).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(detectSourceList(undefined as any)).toBeNull();
  });

  it("pergunta-resposta com '1. ...' não vira lista (só 1 item)", () => {
    const tweet = "Qual a melhor IA pra escrever código?\n1. GitHub Copilot.";
    expect(detectSourceList(tweet)).toBeNull();
  });
});

describe("detectSourceList — listas menores e variações de formatação", () => {
  it("lista com 3 itens e parênteses → detecta corretamente", () => {
    const tweet =
      "3 ferramentas que uso todo dia\n1) Notion - organização\n2) Linear - tarefas\n3) Figma - design";
    const result = detectSourceList(tweet);
    expect(result).not.toBeNull();
    expect(result!.items).toHaveLength(3);
    expect(result!.items.map((i) => i.name)).toContain("Notion");
    expect(result!.items.map((i) => i.name)).toContain("Linear");
    expect(result!.items.map((i) => i.name)).toContain("Figma");
  });

  it("lista com marcador 'N:' → detecta", () => {
    const tweet =
      "5 apps gratuitos\n1: Canva\n2: Notion\n3: Figma\n4: Loom\n5: Slack";
    const result = detectSourceList(tweet);
    expect(result).not.toBeNull();
    expect(result!.items).toHaveLength(5);
  });

  it("announcedCount reflete o número anunciado, não o de itens extraídos", () => {
    // Anuncia 5 mas só tem 3 linhas (tweet truncado)
    const tweet =
      "5 ferramentas incríveis\n1. Canva - design\n2. Notion - notas\n3. Figma - UI";
    const result = detectSourceList(tweet);
    expect(result).not.toBeNull();
    expect(result!.announcedCount).toBe(5);
    expect(result!.items).toHaveLength(3);
  });
});

// ─── Testes do formatador de prompt ───────────────────────────────────────────

describe("formatSourceListForPrompt", () => {
  it("formata itens com nome, highlight e descrição", () => {
    const result = {
      announcedCount: 2,
      items: [
        { name: "free-for-dev", highlight: "131k⭐", description: "hundreds of services with permanent free tiers" },
        { name: "public-apis", highlight: "453k⭐", description: "1,500+ free APIs" },
      ],
    };
    const formatted = formatSourceListForPrompt(result);
    expect(formatted).toContain("1. free-for-dev");
    expect(formatted).toContain("(131k⭐)");
    expect(formatted).toContain("hundreds of services");
    expect(formatted).toContain("2. public-apis");
    expect(formatted).toContain("(453k⭐)");
    expect(formatted).toContain("1,500+ free APIs");
  });

  it("formata item sem highlight nem descrição (só nome)", () => {
    const result = {
      announcedCount: 1,
      items: [{ name: "awesome" }],
    };
    const formatted = formatSourceListForPrompt(result);
    expect(formatted).toBe("1. awesome");
  });

  it("o caso real M-188 produz um bloco com 11 linhas numeradas", () => {
    const result = detectSourceList(REAL_SOURCE_11_REPOS);
    expect(result).not.toBeNull();
    const formatted = formatSourceListForPrompt(result!);
    const lines = formatted.split("\n").filter((l) => l.trim());
    expect(lines).toHaveLength(11);
    expect(lines[0]).toMatch(/^1\./);
    expect(lines[10]).toMatch(/^11\./);
  });
});
