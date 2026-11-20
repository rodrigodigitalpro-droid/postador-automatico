import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  countEmojis,
  detectHardSlopInText,
  evaluateAntiSlop,
  evaluateGeneratedContent,
  fixHookAnglicisms,
  hasHardSlop,
  HASHTAG_CAP,
  MAX_HASHTAGS_INSTAGRAM,
  capHashtagBlock,
  sanitizeHashtags,
  stripGenericHashtags,
} from "../anti-slop-guard.js";

describe("M-82 — clichê de abertura só na ABERTURA (não no meio do roteiro)", () => {
  const baseVideo = {
    format: "video" as const,
    script: "",
    caption: "Veja os agentes de IA na prática.",
    hashtags: ["#ia", "#agentes"],
  };

  it("reel com 'prepare-se para' NO MEIO do roteiro NÃO é violação dura (era o falso-positivo que travava o auto)", () => {
    const content = {
      ...baseVideo,
      script:
        "Agentes de IA já saíram do laboratório. Se você acha que IA é só pra escrever e-mail, prepare-se para mudar de ideia. O Gemini Spark faz tudo sozinho.",
    };
    const report = evaluateGeneratedContent(content);
    expect(report.hardViolations).not.toContain("hook:cliche-de-abertura");
    expect(hasHardSlop(report)).toBe(false);
  });

  it("reel com 'Prepare-se para' NA ABERTURA continua sendo violação dura", () => {
    const content = {
      ...baseVideo,
      script:
        "Prepare-se para o que vem aí. Agentes de IA vão mudar tudo no trabalho.",
    };
    const report = evaluateGeneratedContent(content);
    expect(report.hardViolations).toContain("hook:cliche-de-abertura");
  });

  it("quando há hookFrase, o clichê no meio do script segue ignorado", () => {
    const content = {
      ...baseVideo,
      hookFrase: "AGENTES DE IA VÃO MUDAR SEU TRABALHO",
      script: "Detalhe: prepare-se para a próxima onda de ferramentas.",
    };
    const report = evaluateGeneratedContent(content);
    expect(report.hardViolations).not.toContain("hook:cliche-de-abertura");
  });
});

describe("fixHookAnglicisms (M-79 — hook 100% PT-BR)", () => {
  it("corrige o caso real do reel ('AGENTS' → 'AGENTES')", () => {
    expect(fixHookAnglicisms("AGENTS DE IA VÃO MUDAR SEU TRABALHO")).toBe(
      "AGENTES DE IA VÃO MUDAR SEU TRABALHO"
    );
  });

  it("traduz anglicismos comuns preservando a CAIXA ALTA", () => {
    expect(fixHookAnglicisms("ESTAS TOOLS SÃO FREE")).toBe(
      "ESTAS FERRAMENTAS SÃO GRÁTIS"
    );
    expect(fixHookAnglicisms("7 TIPS DE IA")).toBe("7 DICAS DE IA");
  });

  it("NÃO toca em nomes próprios nem em loanwords de tech", () => {
    expect(fixHookAnglicisms("VOCÊ USA O CHATGPT ERRADO")).toBe(
      "VOCÊ USA O CHATGPT ERRADO"
    );
    expect(fixHookAnglicisms("CRIE PROMPTS MELHORES NO GEMINI")).toBe(
      "CRIE PROMPTS MELHORES NO GEMINI"
    );
  });

  it("não casa anglicismo dentro de palavra não-relacionada", () => {
    // 'agent' está dentro de 'urgente'? não — \\b por token; aqui garantimos
    // que uma palavra PT que CONTÉM um termo do mapa não é alterada.
    expect(fixHookAnglicisms("URGENTE: NOVA IA")).toBe("URGENTE: NOVA IA");
  });
});

describe("detectHardSlopInText (M-70 — texto livre: CTA + clichê)", () => {
  it("pega CTA desonesta 'link na bio'", () => {
    expect(detectHardSlopInText("O link tá na bio, corre!")).toContain("cta:link-na-bio");
  });

  it("pega entrega por DM/comentário", () => {
    expect(detectHardSlopInText("comenta AQUI que eu te mando o material no direct")).toContain(
      "cta:entrega-dm-comentario"
    );
  });

  it("pega clichê de IA ('muda o jogo')", () => {
    expect(detectHardSlopInText("essa ferramenta muda o jogo de vez")).toContain(
      "slop:cliche-de-ia"
    );
  });

  it("texto limpo e específico não acusa nada", () => {
    expect(detectHardSlopInText("Testei o NotebookLM por 7 dias e cortei 3h de leitura.")).toEqual(
      []
    );
  });
});

describe("M-118 — hedging temporal é violação DURA (caso real publicado)", () => {
  it("pega o caso publicado: 'pode ter acabado (ou não, dependendo da fase)'", () => {
    const publicado =
      "A Copa do Mundo pode ter acabado (ou não, dependendo da fase), mas as lições valem ouro.";
    expect(detectHardSlopInText(publicado)).toContain("slop:hedging-temporal");
  });

  it("pega variações: 'se ainda estiver rolando' e 'may have already ended'", () => {
    expect(detectHardSlopInText("aproveita o evento se ainda estiver rolando")).toContain(
      "slop:hedging-temporal"
    );
    expect(detectHardSlopInText("the tournament may have already ended by now")).toContain(
      "slop:hedging-temporal"
    );
  });

  it("afirmação SEGURA sobre evento não acusa (sem hedge, sem violação)", () => {
    expect(
      detectHardSlopInText("A final da Copa é domingo e a lição de estratégia vale pra IA.")
    ).toEqual([]);
  });

  it("'pode ter' fora de contexto de evento não acusa (regex estreita)", () => {
    expect(detectHardSlopInText("Seu prompt pode ter mais contexto do que você imagina.")).toEqual(
      []
    );
  });
});

describe("evaluateAntiSlop (M-70 — post completo)", () => {
  it("abertura-clichê no gancho é violação DURA", () => {
    const r = evaluateAntiSlop({
      hook: "Hoje eu vou te mostrar como crescer no Instagram",
      body: "passo 1, passo 2",
    });
    expect(r.hardViolations).toContain("hook:cliche-de-abertura");
    expect(hasHardSlop(r)).toBe(true);
  });

  it("CTA desonesta no corpo é violação DURA", () => {
    const r = evaluateAntiSlop({
      hook: "3 erros que matam seu alcance no Reels",
      body: "Detalho cada um. O link completo tá na bio.",
    });
    expect(r.ctaViolations).toContain("link-na-bio");
    expect(hasHardSlop(r)).toBe(true);
  });

  it("conteúdo forte e específico passa limpo (sem hard, sem soft de especificidade)", () => {
    const r = evaluateAntiSlop({
      hook: "O ChatGPT tem 1 recurso que 90% ignora",
      body: "Ative o modo de voz e ganhe 2h por semana. Testei no Canva também.",
      hashtags: ["#inteligenciaartificial", "#chatgpt", "#produtividade"],
    });
    expect(hasHardSlop(r)).toBe(false);
    expect(r.softViolations).not.toContain("sem-especificidade");
  });

  it("hook sem número nem coisa nomeada vira SOFT 'sem-especificidade' (não bloqueia)", () => {
    // M-167 — o exemplo antigo ("pare de perder tempo") virou violação DURA
    // de tema batido (política nova); o caso soft usa genérico não-batido.
    const r = evaluateAntiSlop({
      hook: "melhore sua rotina com pequenos passos",
      body: "foque no que importa e siga em frente",
    });
    expect(r.softViolations).toContain("sem-especificidade");
    expect(hasHardSlop(r)).toBe(false); // soft NÃO bloqueia sozinho
  });

  it("M-167 — 'pare de perder tempo' agora é violação DURA (tema batido)", () => {
    const r = evaluateAntiSlop({
      hook: "pare de perder tempo agora",
      body: "foque no que importa e siga em frente",
    });
    expect(hasHardSlop(r)).toBe(true);
  });

  it("limpa hashtags genéricas e sinaliza quando a maioria era genérica", () => {
    const r = evaluateAntiSlop({
      hook: "5 prompts de IA que economizam 1h",
      body: "lista salvável",
      hashtags: ["#fyp", "#viral", "#instagood", "#promptengineering"],
    });
    expect(r.cleanedHashtags).toEqual(["#promptengineering"]);
    expect(r.removedHashtags).toEqual(["#fyp", "#viral", "#instagood"]);
    expect(r.softViolations).toContain("hashtags-genericas");
  });
});

describe("stripGenericHashtags (M-70)", () => {
  it("remove genéricas (inclusive com acento/caixa) e mantém de nicho", () => {
    const { cleaned, removed } = stripGenericHashtags([
      "#Motivação",
      "#FYP",
      "#marketingdigital",
      "#viralReels",
    ]);
    expect(cleaned).toEqual(["#marketingdigital"]);
    expect(removed).toEqual(["#Motivação", "#FYP", "#viralReels"]);
  });

  it("lista vazia → vazio", () => {
    expect(stripGenericHashtags([])).toEqual({ cleaned: [], removed: [] });
  });
});

describe("M-125/M-233 — teto duro de hashtags (cap de 5 após a limpeza)", () => {
  // Tags claramente de nicho (nenhuma na denylist de genéricas).
  const niche = (i: number) => `#promptengineering${i}`;

  it("sanitizeHashtags corta no teto de 5 mantendo as PRIMEIRAS (mais específicas, por contrato do prompt)", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => niche(i + 1));
    const r = sanitizeHashtags(twelve);
    expect(r.hashtags).toEqual(twelve.slice(0, HASHTAG_CAP));
    expect(r.overflow).toEqual(twelve.slice(HASHTAG_CAP));
    expect(r.removedGeneric).toEqual([]);
  });

  it("remove as genéricas ANTES do cap — genérica não gasta vaga do teto", () => {
    const specifics = Array.from({ length: 9 }, (_, i) => niche(i + 1));
    const r = sanitizeHashtags(["#fyp", "#viral", ...specifics]);
    expect(r.removedGeneric).toEqual(["#fyp", "#viral"]);
    // 9 específicas sobram → 5 publicam, da 6ª em diante vai pro overflow (não some mudo).
    expect(r.hashtags).toEqual(specifics.slice(0, 5));
    expect(r.overflow).toEqual(specifics.slice(5));
  });

  it("lista dentro do teto passa intacta (overflow vazio)", () => {
    const five = Array.from({ length: 5 }, (_, i) => niche(i + 1));
    expect(sanitizeHashtags(five)).toEqual({
      hashtags: five,
      removedGeneric: [],
      overflow: [],
    });
  });

  it("caso real (~20 tags publicadas): evaluateGeneratedContent entrega no máx 5 e reporta o corte", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => niche(i + 1));
    const report = evaluateGeneratedContent({
      format: "image" as const,
      script: "O Gemini resume qualquer PDF em 3 passos.",
      caption:
        "Abre o Gemini, anexa o PDF e pede 'resuma em 10 pontos'. Salva pra usar depois.",
      hashtags: twenty,
    });
    expect(report.cleanedHashtags).toEqual(twenty.slice(0, HASHTAG_CAP));
    expect(report.overflowHashtags).toEqual(twenty.slice(HASHTAG_CAP));
    // Parede de tag ESPECÍFICA não é slop de conteúdo: o cap resolve sozinho,
    // sem mandar o post pra revisão humana por causa disso.
    expect(hasHardSlop(report)).toBe(false);
  });
});

describe("M-233 — teto de 5 hashtags do Instagram (assinatura conta)", () => {
  const niche = (i: number) => `#promptengineering${i}`;
  const nine = Array.from({ length: 9 }, (_, i) => niche(i + 1));
  const envOrig = {
    sig: process.env.SIGNATURE_HASHTAG,
    max: process.env.MAX_HASHTAGS,
  };
  beforeEach(() => {
    delete process.env.SIGNATURE_HASHTAG;
    delete process.env.MAX_HASHTAGS;
  });
  afterEach(() => {
    for (const [k, v] of [
      ["SIGNATURE_HASHTAG", envOrig.sig],
      ["MAX_HASHTAGS", envOrig.max],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("o teto padrão é 5 (regra do Instagram desde dez/2025)", () => {
    expect(MAX_HASHTAGS_INSTAGRAM).toBe(5);
    expect(HASHTAG_CAP).toBe(5);
    expect(sanitizeHashtags(nine).hashtags).toEqual(nine.slice(0, 5));
  });

  it("9 tags + assinatura (no fim) → exatamente 5, assinatura incluída", () => {
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    const r = sanitizeHashtags([...nine, "#iadescomplicada"]);
    expect(r.hashtags).toHaveLength(5);
    expect(r.hashtags).toEqual([...nine.slice(0, 4), "#iadescomplicada"]);
    expect(r.overflow).toEqual(nine.slice(4));
  });

  it("assinatura comparada sem '#', caixa e acento; duplicata não gasta vaga", () => {
    process.env.SIGNATURE_HASHTAG = "#IADescomplicada";
    const r = sanitizeHashtags(["iadescomplicada", ...nine, "#iadescomplicada"]);
    expect(r.hashtags).toEqual([...nine.slice(0, 4), "iadescomplicada"]);
  });

  it("assinatura configurada mas ausente da lista → não é injetada", () => {
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    expect(sanitizeHashtags(nine).hashtags).toEqual(nine.slice(0, 5));
  });

  it("env MAX_HASHTAGS é respeitada (e valor inválido cai no default 5)", () => {
    process.env.MAX_HASHTAGS = "3";
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    expect(sanitizeHashtags([...nine, "#iadescomplicada"]).hashtags).toEqual([
      ...nine.slice(0, 2),
      "#iadescomplicada",
    ]);
    process.env.MAX_HASHTAGS = "abc";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(sanitizeHashtags(nine).hashtags).toHaveLength(5);
    warn.mockRestore();
  });

  it("capHashtagBlock: legenda final com 9 tags + assinatura → 5 com a assinatura", () => {
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    const block = [...nine, "#iadescomplicada"].join(" ");
    const out = capHashtagBlock("Legenda sem tag.", block).split(" ");
    expect(out).toHaveLength(5);
    expect(out).toContain("#iadescomplicada");
  });

  it("capHashtagBlock: hashtags do CORPO consomem vagas do bloco", () => {
    const out = capHashtagBlock("Testei o #sora e o #veo hoje.", nine.join(" "));
    expect(out.split(" ")).toEqual(nine.slice(0, 3));
    // Corpo já no teto → bloco some.
    expect(capHashtagBlock("#a #b #c #d #e", nine.join(" "))).toBe("");
    // '#' solto ou colado em palavra/URL não conta como hashtag.
    expect(
      capHashtagBlock("Nota 10 # e site.com/x#y", nine.join(" ")).split(" ")
    ).toHaveLength(5);
  });
});

// ── M-141 (cérebro viral) — clichê de guru MEDIDO e reprovado (0,83x) ──
describe("clichê 'segredo que ninguém conta' (M-141)", () => {
  it("gancho com 'segredo que ninguém conta' é violação DURA de abertura", () => {
    const report = evaluateGeneratedContent({
      format: "image",
      script: "O segredo que ninguém te conta sobre o ChatGPT",
      caption: "O segredo que ninguém te conta sobre o ChatGPT. Veja como usar.",
      hashtags: ["ia"],
    } as never);
    expect(report.hardViolations).toContain("hook:cliche-de-abertura");
  });

  it("variante em inglês também cai ('secret nobody tells you')", () => {
    const report = evaluateGeneratedContent({
      format: "image",
      script: "The secret nobody tells you about AI agents",
      caption: "The secret nobody tells you about AI agents.",
      hashtags: ["ia"],
    } as never);
    expect(report.hardViolations).toContain("hook:cliche-de-abertura");
  });

  it("mencionar 'segredo' de forma normal NÃO dispara (precisão da regex)", () => {
    const report = evaluateGeneratedContent({
      format: "image",
      script: "O Gemini 3 processa 1 milhão de tokens sem segredo nenhum",
      caption: "O Gemini 3 processa 1 milhão de tokens sem segredo nenhum. Teste grátis.",
      hashtags: ["gemini"],
    } as never);
    expect(report.hardViolations).not.toContain("hook:cliche-de-abertura");
  });
});

// M-186 — LISTICLE NUMERADO: 0 de 42 posts manuais abrem com número
describe("M-186 — gancho com número/listicle é violação DURA de abertura", () => {
  it("'5 ferramentas de IA que...' no gancho = violação dura", () => {
    const r = evaluateAntiSlop({
      hook: "5 ferramentas de IA que vão mudar seu trabalho hoje",
      body: "lista aqui",
    });
    expect(r.hardViolations).toContain("hook:cliche-de-abertura");
    expect(hasHardSlop(r)).toBe(true);
  });

  it("'3 formas de usar o Gemini' no gancho = violação dura", () => {
    const r = evaluateAntiSlop({
      hook: "3 formas de usar o Gemini para produzir mais",
      body: "dica 1, dica 2",
    });
    expect(r.hardViolations).toContain("hook:cliche-de-abertura");
  });

  it("'7 dicas de produtividade' no gancho = violação dura", () => {
    const r = evaluateAntiSlop({
      hook: "7 dicas de produtividade com IA que funcionam",
      body: "veja aqui",
    });
    expect(r.hardViolations).toContain("hook:cliche-de-abertura");
  });

  it("número como fato factual dentro do gancho NÃO dispara (ex.: 'Uma cineasta de 23 anos...')", () => {
    // Um número que é dado factual (não listicle) não deve ser banido
    const r = evaluateAntiSlop({
      hook: "Uma cineasta de 23 anos ganhou 1 milhão de dólares com um curta",
      body: "e ela usou apenas IA aberta para fazer isso",
    });
    expect(r.hardViolations).not.toContain("hook:cliche-de-abertura");
  });

  it("gancho com revelação factual surpreendente passa limpo", () => {
    const r = evaluateAntiSlop({
      hook: "A China lançou uma IA open-source que transforma vídeos em cenas 3D",
      body: "o modelo é gratuito e já está no GitHub",
    });
    expect(hasHardSlop(r)).toBe(false);
  });

  it("gancho com dor do leitor devolvida passa limpo", () => {
    const r = evaluateAntiSlop({
      hook: "Você se sente perdido na avalanche de ferramentas?",
      body: "a culpa não é sua",
    });
    expect(hasHardSlop(r)).toBe(false);
  });

  it("avaliação em GeneratedContent: hookFrase listicle = violação dura no reel", () => {
    const report = evaluateGeneratedContent({
      format: "video",
      hookFrase: "5 FERRAMENTAS DE IA GRÁTIS QUE MUDAM SEU DIA",
      script: "veja essas ferramentas",
      caption: "Confira a lista.",
      hashtags: ["#ia"],
    } as never);
    expect(report.hardViolations).toContain("hook:cliche-de-abertura");
  });
});

// M-186 — EMOJI: mediana 0, média 0,6 nos posts manuais; guarda determinística
describe("M-186 — contagem de emojis e guarda de excesso", () => {
  it("countEmojis: texto sem emoji → 0", () => {
    expect(countEmojis("Texto limpo sem emoji nenhum.")).toBe(0);
  });

  it("countEmojis: conta emojis corretamente", () => {
    expect(countEmojis("Salva 👇 esse post 🔥 e segue ✨")).toBe(3);
  });

  it("countEmojis: emoji funcional único → 1", () => {
    expect(countEmojis("Salva esse post 👇")).toBe(1);
  });

  it("evaluateAntiSlop: acima de 2 emojis vira soft 'emoji-excessivo'", () => {
    const r = evaluateAntiSlop({
      hook: "O Gemini faz isso 🔥 e também aquilo ✨",
      body: "e ainda tem mais 👇 uma feature incrível 🚀",
    });
    expect(r.softViolations).toContain("emoji-excessivo");
    // Soft NÃO bloqueia sozinho
    expect(hasHardSlop(r)).toBe(false);
  });

  it("evaluateAntiSlop: 2 emojis ou menos NÃO vira violação", () => {
    const r = evaluateAntiSlop({
      hook: "O Gemini faz isso 🔥",
      body: "e salva esse post 👇",
    });
    expect(r.softViolations).not.toContain("emoji-excessivo");
  });

  it("evaluateAntiSlop: zero emojis → sem violação de emoji", () => {
    const r = evaluateAntiSlop({
      hook: "Uma cineasta de 23 anos ganhou 1 milhão com um curta",
      body: "ela usou IA aberta disponível hoje",
    });
    expect(r.softViolations).not.toContain("emoji-excessivo");
  });

  it("emoji no append do motor (🎥 via @autor) NÃO conta — avaliação roda antes do append", () => {
    // O anti-slop roda no GeneratedContent RAW (sem appends do motor).
    // O 🎥 só aparece depois no enqueue. Testamos que o conteúdo limpo da IA
    // com 1 emoji funcional (👇) passa sem violar.
    const report = evaluateGeneratedContent({
      format: "video",
      hookFrase: "A CHINA LANÇOU UMA IA QUE TRANSFORMA VÍDEOS",
      script: "A China lançou uma IA open-source. Salva esse vídeo 👇",
      caption: "Incrível o que saiu hoje.",
      hashtags: ["#ia"],
    } as never);
    expect(report.softViolations).not.toContain("emoji-excessivo");
  });
});
