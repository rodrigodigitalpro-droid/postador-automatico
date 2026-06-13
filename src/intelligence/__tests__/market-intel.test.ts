import { describe, it, expect } from "vitest";
import {
  buildMarketIntelPrompt,
  parseMarketBrief,
  formatMarketBriefForPrompt,
  todayUTC,
  type MarketBrief,
} from "../market-intel.js";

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

  it("instrui a usar no máximo um ângulo", () => {
    const out = formatMarketBriefForPrompt(brief);
    expect(out.toLowerCase()).toContain("at most one");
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
