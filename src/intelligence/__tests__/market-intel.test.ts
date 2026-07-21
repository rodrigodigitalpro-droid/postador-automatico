import { describe, it, expect } from "vitest";
import {
  buildMarketIntelPrompt,
  parseMarketBrief,
  formatMarketBriefForPrompt,
  hasHotNewsAngle,
  looksSeasonalVague,
  isStrongNewsBrief,
  looksBroadTrend,
  extractDomain,
  sourceProofMatchesBrief,
  todayUTC,
  validateBriefFreshness,
  stripUnverifiedUrls,
  type MarketBrief,
} from "../market-intel.js";
import type { HNHeadline } from "../hackernews.js";

describe("looksSeasonalVague + isStrongNewsBrief (M-90)", () => {
  const brief = (angles: MarketBrief["angles"]): MarketBrief => ({
    niche: "inteligência artificial",
    date: "2026-06-28",
    angles,
  });

  it("brief sazonal ('Verão da IA', mid-year, playlist) é detectado como vago", () => {
    const sazonal = brief([
      { hook: "Your summer AI playlist just got an upgrade", angle: "summer entertainment", type: "sazonal" },
      { hook: "Mid-year AI ethics check", angle: "midpoint of 2026 review", type: "debate" },
      { hook: "The summer hiring boom for AI pros", angle: "Q3 hiring ramps up", type: "recorrente" },
    ]);
    expect(looksSeasonalVague(sazonal)).toBe(true);
    expect(isStrongNewsBrief(sazonal)).toBe(false); // tem "debate" mas é sazonal → não forte
  });

  it("brief com evento REAL nomeado não é sazonal e é forte", () => {
    const real = brief([
      { hook: "Claude Opus 4.8 vs GPT-5.5 Pro race heats up", angle: "frontier model competition", type: "tendência" },
      { hook: "EU AI Act fully applies in August", angle: "regulation is now an obligation", type: "evento" },
    ]);
    expect(looksSeasonalVague(real)).toBe(false);
    expect(isStrongNewsBrief(real)).toBe(true);
  });

  it("ângulos vazios → tratado como vago (força reuso)", () => {
    expect(looksSeasonalVague(brief([]))).toBe(true);
  });
});

describe("validateBriefFreshness (M-118 — mata o brief de memória de treino)", () => {
  const brief = (angles: MarketBrief["angles"]): MarketBrief => ({
    niche: "inteligência artificial",
    date: "2026-07-09",
    angles,
  });

  // Casos REAIS do incidente 2026-07-09 (briefs contaminados no banco).
  it("derruba ângulo com ano-calendário passado no texto ('Paris 2024 Olympics')", () => {
    const contaminado = brief([
      { hook: "The Paris 2024 Olympics are just weeks away", angle: "AI powering the games", type: "evento" },
      { hook: "Novo modelo lidera benchmark", angle: "corrida de modelos", type: "tendência" },
      { hook: "Regulação de IA avança na UE", angle: "prazo final se aproxima", type: "debate" },
    ]);
    const out = validateBriefFreshness(contaminado, "2026-07-09");
    expect(out).not.toBeNull();
    expect(out!.angles).toHaveLength(2);
    expect(out!.angles.some((a) => a.hook.includes("2024"))).toBe(false);
  });

  it("derruba ângulo com ano passado na URL ('/2024/02/15/')", () => {
    const contaminado = brief([
      { hook: "Sora is dropping jaws", angle: "video generation", type: "lançamento", url: "https://www.theverge.com/2024/2/15/sora-explained" },
      { hook: "Chips novos anunciados", angle: "hardware", type: "lançamento" },
      { hook: "Debate de agentes autônomos", angle: "autonomia", type: "debate" },
    ]);
    const out = validateBriefFreshness(contaminado, "2026-07-09");
    expect(out!.angles).toHaveLength(2);
  });

  it("derruba ângulo com hedging temporal ('if one occurred')", () => {
    const contaminado = brief([
      { hook: "From Champions League drama to AI", angle: "Drawing parallels with a recent major sporting event (if one occurred), creators can...", type: "tendência" },
      { hook: "Lançamento real desta semana", angle: "produto nomeado", type: "lançamento" },
      { hook: "Debate quente de regulação", angle: "posições divididas", type: "debate" },
    ]);
    const out = validateBriefFreshness(contaminado, "2026-07-09");
    expect(out!.angles).toHaveLength(2);
    expect(out!.angles.some((a) => a.angle.includes("if one occurred"))).toBe(false);
  });

  it("contaminação geral (sobra <2 tendo caído algum) → brief inteiro rejeitado", () => {
    const podre = brief([
      { hook: "Euro 2024 final thrills", angle: "comebacks", type: "evento" },
      { hook: "Apple Intelligence at WWDC", angle: "on-device AI", type: "lançamento", url: "https://apple.com/newsroom/2024/06/apple-intelligence" },
      { hook: "Só este sobrou", angle: "genérico", type: "debate" },
    ]);
    expect(validateBriefFreshness(podre, "2026-07-09")).toBeNull();
  });

  it("brief limpo passa INTACTO (mesma referência, nada aparado)", () => {
    const limpo = brief([
      { hook: "Claude Opus 4.8 vs GPT-5.5 Pro race heats up", angle: "frontier competition", type: "tendência" },
      { hook: "EU AI Act fully applies in August", angle: "regulation lands", type: "evento" },
    ]);
    expect(validateBriefFreshness(limpo, "2026-07-09")).toBe(limpo);
  });

  it("ano ATUAL e futuro não derrubam ('World Cup 2026 final')", () => {
    const atual = brief([
      { hook: "World Cup 2026 final week rides the wave", angle: "trendjack", type: "evento" },
      { hook: "Roadmap 2027 anunciado", angle: "planos futuros", type: "lançamento" },
    ]);
    expect(validateBriefFreshness(atual, "2026-07-09")).toBe(atual);
  });

  it("null/undefined → null (gracioso)", () => {
    expect(validateBriefFreshness(null, "2026-07-09")).toBeNull();
    expect(validateBriefFreshness(undefined, "2026-07-09")).toBeNull();
  });
});

describe("buildMarketIntelPrompt", () => {
  it("inclui o nicho e a data", () => {
    const p = buildMarketIntelPrompt("nutrição esportiva", "2026-06-01");
    expect(p).toContain("nutrição esportiva");
    expect(p).toContain("2026-06-01");
  });

  it("injeta o posicionamento quando fornecido", () => {
    const p = buildMarketIntelPrompt("fitness", "2026-06-01", "Treino sem dor");
    expect(p).toContain("Treino sem dor");
  });

  it("omite o posicionamento quando ausente", () => {
    const p = buildMarketIntelPrompt("fitness", "2026-06-01");
    expect(p).not.toContain("positioning is");
  });
});

describe("parseMarketBrief", () => {
  const niche = "fitness";
  const date = "2026-06-01";

  it("parseia JSON válido e preenche niche/date", () => {
    const raw = JSON.stringify({
      angles: [{ hook: "Gancho", angle: "Por quê", type: "sazonal" }],
    });
    const brief = parseMarketBrief(raw, niche, date);
    expect(brief).not.toBeNull();
    expect(brief!.niche).toBe(niche);
    expect(brief!.date).toBe(date);
    expect(brief!.angles).toHaveLength(1);
  });

  it("remove cercas de código markdown", () => {
    const raw =
      '```json\n{"angles":[{"hook":"H","angle":"A","type":"debate"}]}\n```';
    expect(parseMarketBrief(raw, niche, date)).not.toBeNull();
  });

  it("retorna null para JSON inválido", () => {
    expect(parseMarketBrief("isto não é json", niche, date)).toBeNull();
  });

  it("retorna null quando angles está vazio", () => {
    expect(parseMarketBrief('{"angles":[]}', niche, date)).toBeNull();
  });

  it("retorna null quando um angle está malformado", () => {
    const raw = '{"angles":[{"hook":"H"}]}'; // falta angle/type
    expect(parseMarketBrief(raw, niche, date)).toBeNull();
  });

  it("retorna null para entrada vazia", () => {
    expect(parseMarketBrief("", niche, date)).toBeNull();
    expect(parseMarketBrief(null, niche, date)).toBeNull();
  });

  it("captura a nota opcional quando presente", () => {
    const raw =
      '{"angles":[{"hook":"H","angle":"A","type":"sazonal"}],"note":"foco em junho"}';
    const brief = parseMarketBrief(raw, niche, date);
    expect(brief!.note).toBe("foco em junho");
  });
});

describe("formatMarketBriefForPrompt", () => {
  const brief: MarketBrief = {
    niche: "fitness",
    date: "2026-06-01",
    angles: [
      { hook: "Inverno chegou", angle: "estação muda o treino", type: "sazonal" },
      { hook: "Mito da proteína", angle: "debate recorrente", type: "debate" },
    ],
  };

  it("envolve em bloco <market_pulse>", () => {
    const out = formatMarketBriefForPrompt(brief);
    expect(out).toContain("<market_pulse>");
    expect(out).toContain("</market_pulse>");
  });

  it("lista todos os ângulos com tipo, hook e ângulo", () => {
    const out = formatMarketBriefForPrompt(brief);
    expect(out).toContain("[sazonal] Inverno chegou — estação muda o treino");
    expect(out).toContain("[debate] Mito da proteína — debate recorrente");
  });

  it("instrui a usar no máximo um ângulo (modo tempero, default)", () => {
    const out = formatMarketBriefForPrompt(brief);
    expect(out.toLowerCase()).toContain("at most one");
  });

  it("M-77 — em newsMode, inverte a trava: a notícia vira o TEMA do post", () => {
    const out = formatMarketBriefForPrompt(brief, true);
    expect(out.toLowerCase()).not.toContain("at most one");
    expect(out).toContain("BUILD today's post AROUND");
    expect(out.toLowerCase()).toContain("topic of the post");
  });
});

describe("hasHotNewsAngle (M-77)", () => {
  const make = (type: string): MarketBrief => ({
    niche: "IA",
    date: "2026-06-26",
    angles: [{ hook: "H", angle: "A", type }],
  });

  it("detecta lançamento/evento/tendência/debate/notícia como quente", () => {
    for (const t of ["lançamento", "evento", "tendência", "debate", "notícia"]) {
      expect(hasHotNewsAngle(make(t))).toBe(true);
    }
  });

  it("ignora acento e caixa no tipo livre da IA", () => {
    expect(hasHotNewsAngle(make("LANÇAMENTO"))).toBe(true);
    expect(hasHotNewsAngle(make("Tendencia"))).toBe(true);
  });

  it("evergreen puro (sazonal/recorrente) NÃO é quente", () => {
    expect(hasHotNewsAngle(make("sazonal"))).toBe(false);
    expect(hasHotNewsAngle(make("recorrente"))).toBe(false);
  });

  it("tolera pontuação, palavra extra e plural no tipo livre da IA", () => {
    expect(hasHotNewsAngle(make("Lançamento!"))).toBe(true);
    expect(hasHotNewsAngle(make("notícia urgente"))).toBe(true);
    expect(hasHotNewsAngle(make("tendências de mercado"))).toBe(true);
    expect(hasHotNewsAngle(make("lançamento de produto"))).toBe(true);
  });

  it("NÃO casa quente dentro de palavra não-relacionada", () => {
    expect(hasHotNewsAngle(make("eventualmente recorrente"))).toBe(false);
    expect(hasHotNewsAngle(make("sazonalidade"))).toBe(false);
  });

  it("basta UM ângulo quente entre vários evergreen", () => {
    const brief: MarketBrief = {
      niche: "IA",
      date: "2026-06-26",
      angles: [
        { hook: "H1", angle: "A1", type: "sazonal" },
        { hook: "H2", angle: "A2", type: "lançamento" },
      ],
    };
    expect(hasHotNewsAngle(brief)).toBe(true);
  });
});

describe("todayUTC", () => {
  it("formata como YYYY-MM-DD", () => {
    expect(todayUTC(new Date("2026-06-01T15:30:00Z"))).toBe("2026-06-01");
  });
});

describe("tendência de trilha sonora (M-41)", () => {
  const niche = "fitness";
  const date = "2026-06-12";

  it("o prompt pede o mood da trilha com a lista fechada e proíbe faixas com copyright", () => {
    const p = buildMarketIntelPrompt(niche, date);
    expect(p).toContain("SOUNDTRACK");
    expect(p).toContain("energetic|uplifting|chill|cinematic|dark|electronic|acoustic");
    expect(p).toContain("NEVER name copyrighted songs or artists");
  });

  it("parseia music válida junto com os ângulos", () => {
    const raw = JSON.stringify({
      angles: [{ hook: "Gancho", angle: "Por quê", type: "tendência" }],
      music: { mood: "dark", style: "phonk pesado em alta" },
    });
    const brief = parseMarketBrief(raw, niche, date);
    expect(brief).not.toBeNull();
    expect(brief!.music?.mood).toBe("dark");
    expect(brief!.music?.style).toBe("phonk pesado em alta");
  });

  it("music inválida é descartada SEM invalidar o brief", () => {
    const raw = JSON.stringify({
      angles: [{ hook: "Gancho", angle: "Por quê", type: "tendência" }],
      music: { mood: 42 },
    });
    const brief = parseMarketBrief(raw, niche, date);
    expect(brief).not.toBeNull();
    expect(brief!.music).toBeUndefined();
  });

  it("music ausente mantém compatibilidade com briefs antigos cacheados", () => {
    const raw = JSON.stringify({
      angles: [{ hook: "Gancho", angle: "Por quê", type: "sazonal" }],
    });
    const brief = parseMarketBrief(raw, niche, date);
    expect(brief).not.toBeNull();
    expect(brief!.music).toBeUndefined();
  });
});

describe("trendjacking amplo + brand safety (pedido do fundador)", () => {
  it("o prompt grounded pede tendências AMPLAS com ponte pro nicho", () => {
    const p = buildMarketIntelPrompt("inteligência artificial", "2026-06-29", undefined, true);
    expect(p).toContain("TRENDJACKING");
    expect(p).toContain("BRIDGE");
    expect(p.toLowerCase()).toContain("sports"); // exemplos de trend amplo
  });

  it("o prompt (grounded e não-grounded) tem trava de BRAND SAFETY contra o sensível", () => {
    const g = buildMarketIntelPrompt("ia", "2026-06-29", undefined, true);
    const ng = buildMarketIntelPrompt("ia", "2026-06-29", undefined, false);
    for (const p of [g, ng]) {
      expect(p).toContain("BRAND SAFETY");
      expect(p.toLowerCase()).toContain("tragedies");
    }
  });

  it("mantém a proibição de inventar fato/placar", () => {
    const p = buildMarketIntelPrompt("ia", "2026-06-29", undefined, true);
    expect(p.toLowerCase()).toMatch(/never invent|real, current facts/i);
  });

  it("newsMode instrui a fazer a PONTE do trend pro nicho (hook→payoff)", () => {
    const brief: MarketBrief = {
      niche: "ia",
      date: "2026-06-29",
      angles: [{ hook: "Brasil virou sobre o Japão", angle: "lição de iteração", type: "evento" }],
    };
    const out = formatMarketBriefForPrompt(brief, true).toLowerCase();
    expect(out).toContain("bridged to the niche");
    expect(out).toContain("payoff");
    // preserva o contrato M-77
    expect(out).toContain("topic of the post");
  });
});

describe("M-109 — filtro de trend amplo (cliente desliga trendjacking)", () => {
  const broad: MarketBrief = {
    niche: "ia",
    date: "2026-06-29",
    angles: [
      { hook: "Brasil venceu a Copa", angle: "lição de persistência com IA", type: "esporte" },
      { hook: "Novo GPT lançado", angle: "o que muda pra quem usa IA", type: "lançamento" },
    ],
  };

  it("looksBroadTrend detecta o ângulo de esporte e ignora a novidade direta do nicho", () => {
    expect(looksBroadTrend(broad.angles[0])).toBe(true);
    expect(looksBroadTrend(broad.angles[1])).toBe(false);
  });

  it("allowBroadTrends=false remove o trend amplo e mantém a novidade do nicho", () => {
    const out = formatMarketBriefForPrompt(broad, false, { allowBroadTrends: false });
    expect(out).not.toContain("Brasil venceu a Copa");
    expect(out).toContain("Novo GPT lançado");
  });

  it("default (allowBroadTrends ligado) mantém TODOS os ângulos", () => {
    const out = formatMarketBriefForPrompt(broad, false);
    expect(out).toContain("Brasil venceu a Copa");
    expect(out).toContain("Novo GPT lançado");
  });

  it("nunca esvazia o bloco: se TODOS forem amplos, mantém os originais", () => {
    const allBroad: MarketBrief = {
      niche: "ia",
      date: "2026-06-29",
      angles: [
        { hook: "Final da Champions", angle: "ponte pro nicho", type: "esporte" },
        { hook: "Filme viral", angle: "ponte pro nicho", type: "tendência" },
      ],
    };
    const out = formatMarketBriefForPrompt(allBroad, false, { allowBroadTrends: false });
    expect(out).toContain("Final da Champions");
    expect(out).toContain("Filme viral");
  });
});


describe("extractDomain (M-110)", () => {
  it("extrai domínio de URL completa (sem esquema, www, path)", () => {
    expect(
      extractDomain("https://www.reuters.com/technology/openai-gpt/")
    ).toBe("reuters.com");
    expect(extractDomain("http://theverge.com/2026/7/2/x?ref=a")).toBe(
      "theverge.com"
    );
  });

  it("normaliza caixa e aceita domínio cru", () => {
    expect(extractDomain("Reuters.com")).toBe("reuters.com");
    expect(extractDomain("FORTUNE.COM/a/b")).toBe("fortune.com");
  });

  it("retorna '' para entrada sem host plausível", () => {
    expect(extractDomain("")).toBe("");
    expect(extractDomain(null)).toBe("");
    expect(extractDomain("nao é url")).toBe(""); // tem espaço → inválido
    expect(extractDomain("semponto")).toBe(""); // sem ponto → não é domínio
  });
});

describe("sourceProofMatchesBrief (M-110 — arquitetura de honestidade)", () => {
  const briefWithUrls: MarketBrief = {
    niche: "inteligência artificial",
    date: "2026-07-03",
    angles: [
      {
        hook: "OpenAI lança GPT-5.5 com raciocínio em tempo real",
        angle: "novo modelo frontier muda o jogo",
        type: "lançamento",
        url: "https://www.reuters.com/technology/openai-gpt-55-launch/",
      },
      {
        hook: "Gemini agora roda agentes no seu computador",
        angle: "Google entra na corrida dos agentes",
        type: "lançamento",
        url: "https://www.theverge.com/2026/7/2/gemini-agents",
      },
    ],
  };

  it("APROVA por URL exata", () => {
    const proof = {
      publisher: "Reuters",
      headline: "OpenAI lança GPT-5.5 com raciocínio em tempo real",
      url: "https://www.reuters.com/technology/openai-gpt-55-launch/",
    };
    expect(sourceProofMatchesBrief(proof, briefWithUrls)).toBe(true);
  });

  it("APROVA por domínio + manchete aproximada (recorte fiel)", () => {
    const proof = {
      publisher: "Reuters",
      // path diferente, mas mesmo domínio + manchete compartilha palavras
      headline: "OpenAI lança GPT-5.5 com raciocínio melhor",
      url: "https://www.reuters.com/tech/openai-story-updated/",
    };
    expect(sourceProofMatchesBrief(proof, briefWithUrls)).toBe(true);
  });

  it("REPROVA domínio certo mas manchete inventada (sem overlap)", () => {
    const proof = {
      publisher: "Reuters",
      headline: "Bitcoin dispara para novo recorde histórico hoje",
      url: "https://www.reuters.com/markets/crypto-story/",
    };
    expect(sourceProofMatchesBrief(proof, briefWithUrls)).toBe(false);
  });

  it("REPROVA domínio que não consta do brief (fonte fabricada)", () => {
    const proof = {
      publisher: "Fake News",
      headline: "OpenAI lança GPT-5.5 com raciocínio em tempo real",
      url: "https://www.fakenews.example/openai-gpt-55/",
    };
    expect(sourceProofMatchesBrief(proof, briefWithUrls)).toBe(false);
  });

  it("REPROVA quando o brief não tem NENHUM ângulo com URL (nada verificável)", () => {
    const briefNoUrls: MarketBrief = {
      niche: "ia",
      date: "2026-07-03",
      angles: [
        { hook: "OpenAI lança GPT-5.5", angle: "novo modelo", type: "lançamento" },
      ],
    };
    const proof = {
      publisher: "Reuters",
      headline: "OpenAI lança GPT-5.5",
      url: "https://www.reuters.com/technology/openai-gpt-55/",
    };
    expect(sourceProofMatchesBrief(proof, briefNoUrls)).toBe(false);
  });

  it("REPROVA proof sem url ou brief nulo (entradas degeneradas)", () => {
    expect(sourceProofMatchesBrief(null, briefWithUrls)).toBe(false);
    expect(
      sourceProofMatchesBrief(
        { publisher: "R", headline: "H", url: "" },
        briefWithUrls
      )
    ).toBe(false);
    expect(
      sourceProofMatchesBrief(
        { publisher: "R", headline: "H", url: "https://reuters.com/x" },
        null
      )
    ).toBe(false);
  });
});

describe("formatMarketBriefForPrompt — fonte para prova documental (M-110)", () => {
  it("anexa [source: url] no ângulo que tem URL, e omite no que não tem", () => {
    const brief: MarketBrief = {
      niche: "ia",
      date: "2026-07-03",
      angles: [
        {
          hook: "OpenAI lança GPT-5.5",
          angle: "novo modelo",
          type: "lançamento",
          url: "https://www.reuters.com/technology/openai-gpt-55/",
        },
        { hook: "Reflexão geral sobre IA", angle: "sem fonte", type: "debate" },
      ],
    };
    const out = formatMarketBriefForPrompt(brief);
    expect(out).toContain(
      "[source: https://www.reuters.com/technology/openai-gpt-55/]"
    );
    // o 2º ângulo (sem url) não ganha tag de fonte
    expect(out).toContain("Reflexão geral sobre IA — sem fonte");
    expect(out).not.toContain("sem fonte [source:");
  });
});

describe("M-168 — manchetes confirmadas do HN no brief", () => {
  const headlines: HNHeadline[] = [
    {
      title: "China's open-weights AI strategy is winning",
      url: "https://example.com/open-weights",
      score: 1178,
      hnUrl: "https://news.ycombinator.com/item?id=1",
    },
    {
      title: "Ask HN: is Claude Code worth it?",
      url: null,
      score: 260,
      hnUrl: "https://news.ycombinator.com/item?id=6",
    },
  ];

  it("com manchetes, o prompt ganha o bloco CONFIRMED (nos dois caminhos)", () => {
    for (const grounded of [true, false]) {
      const p = buildMarketIntelPrompt(
        "ia",
        "2026-07-21",
        undefined,
        grounded,
        headlines
      );
      expect(p).toContain("CONFIRMED REAL tech headlines");
      expect(p).toContain("China's open-weights AI strategy is winning");
      expect(p).toContain("https://example.com/open-weights");
      // Post interno sem url usa o link da discussão como fonte.
      expect(p).toContain("https://news.ycombinator.com/item?id=6");
    }
  });

  it("sem grounding + manchetes: url permitida SÓ da lista confirmada; sem manchetes: proibida", () => {
    const withHn = buildMarketIntelPrompt("ia", "2026-07-21", undefined, false, headlines);
    expect(withHn).toContain("CONFIRMED headlines above");
    expect(withHn).toContain(`"url"`);
    const without = buildMarketIntelPrompt("ia", "2026-07-21", undefined, false);
    expect(without).toContain(`Do NOT include any "url" field`);
    expect(without).not.toContain("CONFIRMED REAL tech headlines");
  });

  it("stripUnverifiedUrls: só a URL confirmada sobrevive; allowlist vazia remove todas", () => {
    const brief: MarketBrief = {
      niche: "ia",
      date: "2026-07-21",
      angles: [
        {
          hook: "a",
          angle: "b",
          type: "evento",
          url: "https://example.com/open-weights",
        },
        {
          hook: "c",
          angle: "d",
          type: "debate",
          url: "https://alucinada.example.com/fake",
        },
        { hook: "e", angle: "f", type: "sazonal" },
      ],
    };
    const allowed = new Set(["https://example.com/open-weights"]);
    const out = stripUnverifiedUrls(brief, allowed);
    expect(out?.angles[0].url).toBe("https://example.com/open-weights");
    expect(out?.angles[1].url).toBeUndefined();
    expect(out?.angles[2].url).toBeUndefined();
    const none = stripUnverifiedUrls(brief, new Set());
    expect(none?.angles.every((a) => a.url === undefined)).toBe(true);
    expect(stripUnverifiedUrls(null, allowed)).toBeNull();
  });
});
