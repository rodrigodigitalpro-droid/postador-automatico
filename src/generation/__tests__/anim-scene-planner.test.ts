import { describe, it, expect } from "vitest";
import {
  planAnimScenes,
  distillHeadline,
  extractStat,
  splitList,
  emphasize,
} from "../anim-scene-planner.js";

describe("anim-scene-planner — extractStat", () => {
  it("extrai porcentagem no início como número", () => {
    const s = extractStat("80% do seu tempo é desperdiçado");
    expect(s).not.toBeNull();
    expect(s!.number).toBe("80%");
    expect(s!.rest.toLowerCase()).toContain("tempo");
  });

  it("extrai valor em reais", () => {
    const s = extractStat("ganhe R$ 5000 por mês com isso");
    expect(s).not.toBeNull();
    expect(s!.number.replace(/\s+/g, "")).toBe("R$5000".replace(/\s+/g, ""));
  });

  it("retorna null quando não há número", () => {
    expect(extractStat("isso muda tudo na sua vida")).toBeNull();
  });

  it("ignora número solto lá no meio da frase (não é manchete numérica)", () => {
    // número depois de >40 chars → não vira stat gigante
    const s = extractStat(
      "uma explicação bem longa e detalhada sobre o assunto que só cita 3 coisas"
    );
    expect(s).toBeNull();
  });

  it("NÃO trata número de VERSÃO como stat (Gemini 3.5, GPT-5.6)", () => {
    expect(extractStat("ATÉ O GOOGLE ADIOU O GEMINI 3.5")).toBeNull();
    expect(extractStat("o GPT-5.6 chegou")).toBeNull();
    // decimal COM unidade ainda é estatística válida
    expect(extractStat("3,5% de ganho")).not.toBeNull();
  });
});

describe("anim-scene-planner — splitList", () => {
  it("quebra por ponto-e-vírgula", () => {
    const items = splitList("planejar; criar; publicar");
    expect(items).toHaveLength(3);
  });

  it("quebra por numeração 1) 2) 3)", () => {
    const items = splitList("1) planejar 2) criar 3) publicar");
    expect(items.length).toBeGreaterThanOrEqual(3);
  });

  it("não quebra texto sem enumeração", () => {
    expect(splitList("uma frase comum sem listas")).toEqual([]);
  });
});

describe("anim-scene-planner — distillHeadline", () => {
  it("remove filler de abertura e limita palavras", () => {
    const h = distillHeadline(
      "Olha, isso aqui vai mudar a sua vida completamente, eu garanto",
      8
    );
    expect(h.toLowerCase().startsWith("olha")).toBe(false);
    expect(h.split(/\s+/).length).toBeLessThanOrEqual(8);
  });

  it("corta na primeira oração (pontuação forte)", () => {
    const h = distillHeadline("Faça isso hoje. E muito mais depois.", 12);
    expect(h).toBe("Faça isso hoje");
  });

  it("nunca devolve string vazia para entrada com conteúdo", () => {
    expect(distillHeadline("teste").length).toBeGreaterThan(0);
  });
});

describe("anim-scene-planner — emphasize", () => {
  it("negrita a palavra de conteúdo mais longa (≥5)", () => {
    expect(emphasize("isso é muito bom")).toContain("**muito**");
  });

  it("é idempotente quando já há destaque", () => {
    const s = "isso é **muito** bom";
    expect(emphasize(s)).toBe(s);
  });

  it("não negrita quando não há palavra longa o bastante", () => {
    expect(emphasize("eu vou ir")).toBe("eu vou ir");
  });
});

describe("anim-scene-planner — planAnimScenes", () => {
  const slides = [
    "80% do seu tempo criando conteúdo é desperdiçado",
    "três ferramentas de IA resolvem isso por você",
    "comece agora seguindo o perfil para não perder nada",
  ];

  it("alinha 1:1 com os slides (não-vazios)", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
    });
    expect(scenes).toHaveLength(slides.length);
  });

  it("capa com número vira stat e expõe o número", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
    });
    expect(scenes[0].type).toBe("stat");
    expect(scenes[0].number).toBe("80%");
  });

  it("capa sem número vira statement com título", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "PARE DE PERDER TEMPO COM CONTEÚDO",
    });
    expect(scenes[0].type).toBe("statement");
    expect((scenes[0].title || "").length).toBeGreaterThan(0);
  });

  it("último slide de vários vira CTA com pílula", () => {
    const scenes = planAnimScenes(slides);
    const last = scenes[scenes.length - 1];
    expect(last.type).toBe("cta");
    expect((last.pill || "").length).toBeGreaterThan(0);
  });

  it("entrada vazia → nenhuma cena", () => {
    expect(planAnimScenes([])).toEqual([]);
    expect(planAnimScenes(["", "   "])).toEqual([]);
  });

  it("uma cena só (sem CTA forçado) não estoura", () => {
    const scenes = planAnimScenes(["isso aqui é muito importante de verdade"]);
    expect(scenes).toHaveLength(1);
    // único slide = capa; sem número → statement
    expect(["statement", "stat"]).toContain(scenes[0].type);
  });

  it("todas as cenas têm um tipo válido do template", () => {
    const scenes = planAnimScenes(slides, { hookFrase: "VEJA ISSO AGORA" });
    for (const s of scenes) {
      expect(["stat", "list", "cta", "statement"]).toContain(s.type);
    }
  });
});
