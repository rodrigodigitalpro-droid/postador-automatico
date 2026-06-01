import { describe, it, expect, vi } from "vitest";

// Mocka o client do banco (db/client importa neon e exige DATABASE_URL).
// Aqui só testamos a função PURA parseStrategy, então um stub vazio basta.
vi.mock("../../db/client.js", () => ({ db: {} }));

import { parseStrategy } from "../strategy-loader.js";

const validStrategyJson = JSON.stringify({
  positioning: "A marca que destrava resultados",
  objective: "Vender a mentoria",
  metric: "30 vendas/mês",
  offer: { what: "Mentoria", monetization: "ticket alto", ticket: "R$2k" },
  icp: {
    who: "Empreendedor iniciante",
    pains: "Sem clareza",
    desires: "Faturamento previsível",
    transformation: "De caos a sistema",
  },
  pillars: [
    { name: "Estratégia", description: "Frameworks" },
    { name: "Bastidores", description: "Prova social" },
  ],
  funnelMix: { topo: 70, meio: 20, fundo: 10 },
  voice: { tone: "direto", dos: ["ser específico"], donts: ["clichês"] },
  kpis: ["alcance", "vendas"],
});

describe("parseStrategy", () => {
  it("parseia um JSON de estratégia válido", () => {
    const s = parseStrategy(validStrategyJson);
    expect(s).not.toBeNull();
    expect(s?.positioning).toBe("A marca que destrava resultados");
    expect(s?.pillars).toHaveLength(2);
    expect(s?.funnelMix.topo).toBe(70);
  });

  it("retorna null para null/undefined/string vazia", () => {
    expect(parseStrategy(null)).toBeNull();
    expect(parseStrategy(undefined)).toBeNull();
    expect(parseStrategy("")).toBeNull();
  });

  it("retorna null para JSON inválido", () => {
    expect(parseStrategy("{not json")).toBeNull();
  });

  it("retorna null quando faltam campos obrigatórios", () => {
    const incomplete = JSON.stringify({ positioning: "x", objective: "y" });
    expect(parseStrategy(incomplete)).toBeNull();
  });

  it("retorna null quando pillars está vazio", () => {
    const obj = JSON.parse(validStrategyJson);
    obj.pillars = [];
    expect(parseStrategy(JSON.stringify(obj))).toBeNull();
  });

  it("retorna null quando funnelMix tem valores não-numéricos", () => {
    const obj = JSON.parse(validStrategyJson);
    obj.funnelMix = { topo: "70", meio: 20, fundo: 10 };
    expect(parseStrategy(JSON.stringify(obj))).toBeNull();
  });
});
