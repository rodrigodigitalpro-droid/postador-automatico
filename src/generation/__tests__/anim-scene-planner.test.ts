import { describe, it, expect } from "vitest";
import {
  planAnimScenes,
  distillHeadline,
  extractStat,
  splitList,
  emphasize,
  dedupeKickerTitle,
  toolWordmarkFromDomain,
  isUsableLabel,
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

// M-112 #rótulos-dinâmicos — RÓTULO ESPECÍFICO OU NADA (lista fixa vetada).
describe("isUsableLabel — só rótulo específico e curto passa (M-112)", () => {
  it("rótulo específico de 2-4 palavras é usável", () => {
    expect(isUsableLabel("VAZAMENTO NA ANTHROPIC")).toBe(true);
    expect(isUsableLabel("3 FERRAMENTAS GRÁTIS")).toBe(true);
    expect(isUsableLabel("R$ 0 POR MÊS")).toBe(true);
  });

  it("rótulo GENÉRICO da denylist é descartado", () => {
    expect(isUsableLabel("O PROBLEMA")).toBe(false);
    expect(isUsableLabel("A VERDADE")).toBe(false);
    expect(isUsableLabel("A VIRADA")).toBe(false);
    expect(isUsableLabel("ATENÇÃO")).toBe(false);
    expect(isUsableLabel("olha isso")).toBe(false); // ignora caixa
    expect(isUsableLabel("Resumindo")).toBe(false);
  });

  it("vazio / só espaços → não usável", () => {
    expect(isUsableLabel("")).toBe(false);
    expect(isUsableLabel("   ")).toBe(false);
    expect(isUsableLabel(undefined)).toBe(false);
  });

  it("frase longa (>4 palavras) não é um rótulo → descartada", () => {
    expect(isUsableLabel("isso aqui é um rótulo longo demais mesmo")).toBe(false);
  });
});

describe("planAnimScenes — labels dinâmicos (M-112)", () => {
  const slides = [
    "80% do seu tempo criando conteúdo é desperdiçado",
    "a Anthropic vazou o próximo modelo em documentos internos",
    "comece agora seguindo o perfil para não perder nada",
  ];

  it("cena com label específico → kicker = label em CAPS", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
      labels: ["", "vazamento na anthropic", ""],
    });
    expect(scenes[1].kicker).toBe("VAZAMENTO NA ANTHROPIC");
  });

  it("cena SEM label → SEM kicker (nada de pill)", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
      labels: ["", "", ""],
    });
    expect(scenes[1].kicker).toBeUndefined();
  });

  it("SEM opts.labels → NENHUMA cena tem kicker (sem lista fixa)", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
    });
    for (const s of scenes) expect(s.kicker).toBeUndefined();
  });

  it("label GENÉRICO vindo da IA é DESCARTADO (denylist local)", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
      labels: ["", "O PROBLEMA", ""],
    });
    // rótulo genérico → cena sem kicker, nunca cai na lista fixa antiga
    expect(scenes[1].kicker).toBeUndefined();
  });

  it("sem kicker, o título/texto ainda é o CONTEÚDO destilado (não vazio)", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
    });
    const mid = scenes[1];
    const content = (mid.title || mid.text || "").replace(/\*/g, "").trim();
    expect(content.length).toBeGreaterThan(0);
  });

  it("labels desalinhados por índice: cada cena pega o SEU label", () => {
    const scenes = planAnimScenes(slides, {
      hookFrase: "80% DO SEU TEMPO É DESPERDIÇADO",
      labels: ["ECONOMIA DE TEMPO", "MODELO VAZADO", "SIGA O PERFIL"],
    });
    // capa (0) recebe seu label; miolo (1) o dele; CTA (último) NÃO usa kicker
    expect(scenes[0].kicker).toBe("ECONOMIA DE TEMPO");
    expect(scenes[1].kicker).toBe("MODELO VAZADO");
    // a cena CTA (última) não renderiza kicker no template — mas o campo pode vir
    expect(scenes[2].type).toBe("cta");
  });
});

// M-107 #3 — o título central do beat nunca repete o rótulo da pílula (kicker).
describe("dedupeKickerTitle — mata kicker==título (M-107 #3)", () => {
  it("duplicação EXATA: re-destila do conteúdo após o separador forte", () => {
    // slide "O problema: todo mundo assina primeiro e testa depois"
    const out = dedupeKickerTitle(
      "O PROBLEMA",
      "O problema: todo mundo assina primeiro e testa depois",
      "O problema: todo mundo assina primeiro e testa depois",
      8
    );
    const norm = out.toLowerCase();
    expect(norm).not.toBe("o problema");
    expect(norm).toContain("todo mundo");
  });

  it("PREFIXO: kicker é prefixo do título destilado → re-destila", () => {
    // título candidato "O problema todo" começa com o kicker "O problema"
    const out = dedupeKickerTitle(
      "O PROBLEMA",
      "O problema todo mundo assina primeiro",
      "O problema: todo mundo assina primeiro e testa depois",
      8
    );
    expect(out.toLowerCase().startsWith("o problema")).toBe(false);
    expect(out.toLowerCase()).toContain("todo mundo");
  });

  it("SEM separador: pula as 2 primeiras palavras", () => {
    // sem dois-pontos/travessão/ponto → resgate = slide sem as 2 primeiras palavras
    const out = dedupeKickerTitle(
      "A VIRADA",
      "A virada",
      "A virada muda tudo pra quem cria conteúdo",
      8
    );
    expect(out.toLowerCase()).not.toBe("a virada");
    expect(out.toLowerCase()).toContain("muda tudo");
  });

  it("SEM duplicação: devolve o título destilado intacto", () => {
    const out = dedupeKickerTitle(
      "A VERDADE",
      "todo mundo assina primeiro e testa depois",
      "todo mundo assina primeiro e testa depois",
      8
    );
    expect(out.toLowerCase()).toContain("todo mundo");
    // não deve virar resgate (nada foi re-destilado)
    expect(out.toLowerCase().startsWith("todo mundo")).toBe(true);
  });

  it("ignora acento e caixa na comparação", () => {
    const out = dedupeKickerTitle(
      "A VIRADA",
      "A viradá",
      "A viradá: chega de pagar caro",
      8
    );
    expect(out.toLowerCase()).toContain("chega de pagar");
  });
});

describe("planAnimScenes — título não repete o kicker (M-107 #3 integração)", () => {
  it("com label específico igual ao início do slide, o título é de CONTEÚDO", () => {
    // M-112 — quando a IA fornece um label específico ("PROBLEMA REAL") que
    // colide com o início do slide ("O problema: ..."), o dedupe re-destila do
    // conteúdo. O label vem da IA agora — não há mais kicker fixo automático.
    const scenes = planAnimScenes(
      [
        "Você paga por IA que é grátis.",
        "O problema: todo mundo assina primeiro e testa depois, e o boleto chega.",
        "Salva esse e me segue que todo dia eu posto uma ferramenta.",
      ],
      {
        hookFrase: "VOCÊ PAGA POR IA QUE É GRÁTIS",
        labels: ["", "O PROBLEMA REAL", ""],
      }
    );
    const mid = scenes[1];
    const title = (mid.title || mid.text || "").toLowerCase().replace(/\*/g, "");
    expect(title).toContain("todo mundo");
  });
});

// M-107 #4/#5 — wordmark/reveal a partir do domínio.
describe("toolWordmarkFromDomain — nome da ferramenta do domínio (M-107 #4/#5)", () => {
  it("canva.com → Canva", () => {
    expect(toolWordmarkFromDomain("canva.com")).toBe("Canva");
  });
  it("tira www. e capitaliza", () => {
    expect(toolWordmarkFromDomain("www.notion.so")).toBe("Notion");
  });
  it("tira esquema e path", () => {
    expect(toolWordmarkFromDomain("https://chatgpt.com/share/abc")).toBe("Chatgpt");
  });
  it("subdomínio: usa o rótulo principal antes do TLD", () => {
    expect(toolWordmarkFromDomain("app.midjourney.com")).toBe("Midjourney");
  });
  it("vazio → string vazia", () => {
    expect(toolWordmarkFromDomain("")).toBe("");
    expect(toolWordmarkFromDomain("   ")).toBe("");
  });
});

// M-106 #3 — manchete nunca começa/termina em palavra de ligação.
import { distillHeadline as dh } from "../anim-scene-planner.js";
describe("distillHeadline — pontas sem conector (M-106 #3)", () => {
  it("apara conector pendurado no fim do corte duro", () => {
    const out = dh("salva esse e me segue que todo dia eu posto uma ferramenta nova", 8);
    expect(out.split(/\s+/).length).toBeGreaterThanOrEqual(2);
    expect(/\b(e|que|eu|o|a|pra|de)$/i.test(out)).toBe(false);
  });
  it("apara conector na abertura", () => {
    const out = dh("esse e me segue pra mais conteúdo de IA aplicada", 8);
    expect(/^(e|que|esse|essa|isso)\b/i.test(out)).toBe(false);
  });
  it("frase curta e completa passa intacta", () => {
    expect(dh("Pare de pagar por ferramentas", 8)).toBe("Pare de pagar por ferramentas");
  });
  it("nunca devolve vazio nem 1 palavra por causa do aparo", () => {
    const out = dh("e o que vai", 8);
    expect(out.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });
});
