import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildRefineSystemPrompt,
} from "./build-prompt.js";
import type { ClientConfig } from "../schemas/client-config.js";
import type {
  Strategy,
  EditorialPick,
} from "../orchestration/editorial-planner.js";

const baseConfig: ClientConfig = {
  clientId: "client-001",
  nicho: "fitness",
  tom: "inspirador",
  idioma: "en-US",
  frequencia: 3,
  modoAgendamento: "ia-sem-dados",
  instagram: {
    pageId: "123456789",
    accessTokenEnvVar: "INSTAGRAM_TOKEN_CLIENT001",
  },
};

describe("buildSystemPrompt", () => {
  it('contains "fitness", "English", and "motivational" for fitness/en-US/inspirador config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("fitness");
    expect(prompt).toContain("English");
    expect(prompt).toContain("motivational");
  });

  it('contains "Brazilian Portuguese" for pt-BR config', () => {
    const prompt = buildSystemPrompt({ ...baseConfig, idioma: "pt-BR" });
    expect(prompt).toContain("Brazilian Portuguese");
  });

  it("contains CTA instruction for any config", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("CTA");
  });

  it('contains "ALL content" and "MUST be written entirely" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("ALL content");
    expect(prompt).toContain("MUST be written entirely");
  });

  it('contains "do not pick the same format every time" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("do not pick the same format every time");
  });

  it('contains "no generic tags" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("no generic tags");
  });

  it("NÃO promete mais 'link in bio' como honesto (regra de integridade)", () => {
    const prompt = buildSystemPrompt(baseConfig).toLowerCase();
    // A doutrina antiga ("Link-in-bio is HONEST and allowed") foi removida.
    expect(prompt).not.toContain("link-in-bio is honest");
    expect(prompt).not.toContain("link in bio, with urgency");
  });

  it("instrui 'links na legenda' e proíbe 'link na bio' (caminho honesto)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("os links estão na legenda");
    // proibição explícita da bio + de inventar URL
    expect(prompt).toContain('"link na bio"');
    expect(prompt.toLowerCase()).toContain("never invent");
  });

  it("reel é UM vídeo coeso: corpo sem CTA/interação e UMA única CTA no fim", () => {
    const prompt = buildSystemPrompt(baseConfig);
    // estrutura coesa HOOK → BODY → CTA
    expect(prompt).toContain("ONE COHESIVE VIDEO");
    expect(prompt).toContain("HOOK → BODY → CTA");
    // corpo é puro valor — sem CTA/follow/interação no meio
    expect(prompt).toContain("THE BODY HAS NO CTA");
    // a CTA é única e só no final
    expect(prompt).toContain("SINGLE FINAL CTA");
    // a doutrina antiga (follow precoce + comando de interação no corpo) saiu
    expect(prompt).not.toContain("EARLY FOLLOW");
    expect(prompt).not.toContain("INTERACTION COMMAND");
    expect(prompt).not.toContain("DOUBLE FINAL CTA");
    // regra ANTERIOR (links na legenda) continua intacta no beat final
    expect(prompt).toContain("os links estão na legenda");
  });
});

describe("M-125 — completude, CTA única e hashtags enxutas", () => {
  it("injeta o bloco <deliver_the_how> com a regra dura valendo pra TODOS os formatos", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("<deliver_the_how>");
    // vale pra legenda, slides E roteiro — não só vídeo (o gap do M-112c)
    expect(prompt).toContain("caption, slides, AND script");
    // o caso real que motivou a regra fica documentado no prompt
    expect(prompt).toContain("truque com o Gemini");
    // tease sem entrega é proibido
    expect(prompt).toContain("teases without delivering is FORBIDDEN");
  });

  it("caption_rules exige NO MÁXIMO UMA CTA — nunca empilhada (caso real: 'comenta!' + 'me segue')", () => {
    const prompt = buildSystemPrompt(baseConfig);
    // M-226 — "EXACTLY ONE" contradizia o "sem CTA é aceitável" do M-186.
    expect(prompt).toContain("AT MOST ONE CTA");
    expect(prompt).not.toContain("EXACTLY ONE CTA");
    expect(prompt).toContain("NEVER STACK CTAs");
    // a pergunta de comentário É a CTA — sem follow/save depois dela
    expect(prompt).toContain("that question IS the CTA");
  });

  it("hashtag_rules pede 3–5 específicas (M-233), nunca parede (o 15–25 antigo saiu)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("Generate 3–5 hashtags");
    expect(prompt).toContain("MOST SPECIFIC FIRST");
    expect(prompt).not.toContain("15–25");
    // âncora antiga preservada (denylist de genéricas segue valendo)
    expect(prompt).toContain("no generic tags");
  });

  it("o refino (M-42) também cobra completude e CTA única — defesa nos dois passes", () => {
    const prompt = buildRefineSystemPrompt(baseConfig);
    expect(prompt).toContain("COMPLETENESS");
    expect(prompt).toContain("AT MOST ONE directive growth CTA");
    expect(prompt).not.toContain("15–25");
  });
});

describe("M-226 — prompt de geração e de reescrita sem contradições", () => {
  it("número como FATO é bom; listicle segue proibido (sem exemplos de listicle)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("NÚMERO COMO FATO É BOM, NÚMERO COMO LISTICLE É PROIBIDO");
    expect(prompt).toContain("a listicle count like \"5 ferramentas\" does NOT count");
    // contradições removidas
    expect(prompt).not.toContain("STRONGLY PREFER a hook built around ONE specific number");
    expect(prompt).not.toContain("LIST-WITH-SAVINGS");
    expect(prompt).not.toContain("ANOTA ESTAS 7 IAS GRATUITAS");
    expect(prompt).not.toContain("3 FERRAMENTAS GRÁTIS");
    expect(prompt).not.toContain('"X tools"');
    expect(prompt).not.toContain("estas N fazem de graça\")");
  });

  it("thread não é mais preferido: carrossel novo é sempre dramatic (M-179)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).not.toContain("PREFER it (with \"dramatic\")");
    expect(prompt).not.toContain('A narrative first-person story is still "thread"');
    expect(prompt).toContain('NEVER choose "thread" for a new post');
    expect(prompt).toContain('Do NOT use "thread" or "default"');
  });

  it("carrossel sem foto: a regra de query concreta não cita mais slideQuery", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).not.toContain("slideQuery");
    expect(prompt).toContain("every brollQueries entry (reel)");
  });

  it("CTA: zero é válido pelo <anti_formula> e sem promessa de resposta", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("ZERO CTA is VALID (M-226) when the <anti_formula>");
    expect(prompt).not.toContain("I'll reply");
    expect(prompt).toContain("never promise to reply to comments");
  });

  it("quality_bar usa exemplo PT-BR do nicho de IA, sem emoji, com aviso de não copiar", () => {
    const prompt = buildSystemPrompt(baseConfig);
    const bar = prompt.slice(prompt.indexOf("<quality_bar>"), prompt.indexOf("</quality_bar>"));
    expect(bar).not.toContain("Health is important");
    expect(bar).not.toContain("3 swaps");
    expect(bar).toContain("ChatGPT");
    expect(bar).toContain("NEVER copy their subject");
    expect(bar).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("reescrita aceita zero CTA, pode devolver sem mudança e alinha listicle/emoji/tamanho", () => {
    const prompt = buildRefineSystemPrompt(baseConfig);
    expect(prompt).not.toContain("EXACTLY ONE");
    expect(prompt).not.toContain("never return it unchanged");
    expect(prompt).toContain("ZERO CTA is VALID");
    expect(prompt).toContain("you MAY return it UNCHANGED");
    expect(prompt).toContain("a listicle hook (\"N ferramentas...\"");
    expect(prompt).toContain("at most 1 emoji per post");
    expect(prompt).toContain("200-400 characters");
    expect(prompt).toContain("500-1800 characters");
  });
});

describe("M-179 — carrossel tipográfico + não copiar exemplos", () => {
  it("o playbook do carrossel pede formato TIPOGRÁFICO (tweet em slides, zero foto)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    // formato tipográfico declarado no format_playbook
    expect(prompt).toContain("TYPOGRAPHIC");
    expect(prompt).toContain("ZERO photos");
    // capa = gancho curto de curiosity gap (não título descritivo)
    expect(prompt).toContain("CURIOSITY GAP");
    // slide 2 = segundo gancho independente (o IG re-serve o slide 2)
    expect(prompt).toContain("SECOND, INDEPENDENT HOOK");
    // 1 ideia por slide com o formato "Título::subtítulo"
    expect(prompt).toContain("Título::subtítulo");
    // passo-a-passo de UI virou território do reel, não do carrossel
    expect(prompt).toContain("belongs to the REEL");
  });

  it("proíbe reproduzir os exemplos do prompt como TEMA do post (M-179)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("DO NOT COPY THE EXAMPLES");
    expect(prompt).toContain("NEVER reproduce a prompt example as the post's theme");
  });

  it("o <deliver_the_how> não carrega mais o exemplo literal copiável do Gemini/PDF", () => {
    const prompt = buildSystemPrompt(baseConfig);
    // o exemplo virou pauta 2x (17/07 e 23/07): a receita literal saiu do how
    expect(prompt).not.toContain('anexa o PDF → pede');
    // mas a REGRA de completude (nomear ferramenta + resultado) segue firme
    expect(prompt).toContain("<deliver_the_how>");
    expect(prompt).toContain("name the TOOL and the CONCRETE RESULT");
  });

  it("o dramatic_format descreve tipografia sobre a identidade Nebula (sem foto)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("TYPOGRAPHIC carousel");
    expect(prompt).toContain("Nebula");
    // a capa antiga "over the photo" saiu — agora é "over the brand gradient"
    expect(prompt).toContain("over the brand gradient");
  });
});

describe("buildUserPrompt", () => {
  it('returns string containing "Generate" with no args', () => {
    const prompt = buildUserPrompt();
    expect(prompt).toContain("Generate");
  });

  it("contains recent format hints when recentFormats provided", () => {
    const prompt = buildUserPrompt(["image", "image"]);
    expect(prompt).toContain("image");
  });
});

const fakeStrategy: Strategy = {
  positioning: "A marca que destrava resultados",
  objective: "Vender a mentoria de 12 semanas",
  metric: "30 vendas/mês",
  offer: { what: "Mentoria 12 semanas", monetization: "ticket alto" },
  icp: {
    who: "Empreendedor iniciante",
    pains: "Sem clareza",
    desires: "Faturamento previsível",
    transformation: "De caos a sistema",
  },
  pillars: [{ name: "Estratégia", description: "Frameworks" }],
  funnelMix: { topo: 70, meio: 20, fundo: 10 },
  voice: { tone: "direto e sem rodeios", dos: ["ser específico"], donts: ["clichês"] },
  kpis: ["alcance", "vendas"],
};

describe("buildSystemPrompt — condicionado pela estratégia (Fase 1B)", () => {
  it("não injeta blocos de estratégia quando chamado com 1 arg (compat)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).not.toContain("<brand_strategy>");
    expect(prompt).not.toContain("<post_assignment>");
    // âncoras premium existentes preservadas
    expect(prompt).toContain("no generic tags");
    expect(prompt).toContain("do not pick the same format every time");
  });

  it("injeta <brand_strategy> e <post_assignment> preservando as âncoras premium", () => {
    const pick: EditorialPick = {
      pillar: "Estratégia",
      stage: "topo",
      intent: "autoridade/valor educacional",
    };
    const prompt = buildSystemPrompt(baseConfig, fakeStrategy, pick);

    expect(prompt).toContain("<brand_strategy>");
    expect(prompt).toContain("<post_assignment>");
    expect(prompt).toContain("A marca que destrava resultados");
    expect(prompt).toContain("Empreendedor iniciante");
    expect(prompt).toContain("direto e sem rodeios");
    expect(prompt).toContain("Estratégia");
    expect(prompt).toContain("topo");
    expect(prompt).toContain("autoridade/valor educacional");
    expect(prompt).toContain("Vender a mentoria de 12 semanas");

    // âncoras premium ainda presentes
    expect(prompt).toContain("no generic tags");
    expect(prompt).toContain("do not pick the same format every time");
    expect(prompt).toContain("CTA");
  });

  it("para 'fundo' instrui CTA direto para a oferta", () => {
    const pick: EditorialPick = {
      pillar: "Oferta",
      stage: "fundo",
      intent: "oferta com CTA direto",
    };
    const prompt = buildSystemPrompt(baseConfig, fakeStrategy, pick);
    expect(prompt).toContain("direct CTA");
    expect(prompt).toContain("Mentoria 12 semanas");
  });
});

describe("M-186 — padrões do criador (42 posts manuais analisados)", () => {
  // Estes testes cobrem o caminho antigo (M-186): CTA_COMMENT_MODE ficou default on em 2026-11-22.
  beforeEach(() => { process.env.CTA_COMMENT_MODE = "off"; });
  afterEach(() => { delete process.env.CTA_COMMENT_MODE; });

  it("proíbe abertura com número/listicle (0 de 42 posts manuais abrem assim)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    // M-226 — o título antigo proibia NÚMERO (contradizia "número como fato").
    expect(prompt).toContain("PROIBIDO ABRIR COM LISTICLE");
    expect(prompt).not.toContain("PROIBIDO ABRIR COM NÚMERO/LISTICLE");
    expect(prompt).toContain("0 (ZERO) dos 42 posts manuais analisados");
    expect(prompt).toContain("N ferramentas");
  });

  it("instrui os 2 padrões de gancho dominantes (revelação factual + dor devolvida)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("REVELAÇÃO FACTUAL SURPREENDENTE");
    expect(prompt).toContain("DOR DO LEITOR DEVOLVIDA");
  });

  it("instrui emoji máximo 1 e somente funcional", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("NO MÁXIMO 1 emoji por post");
    expect(prompt).toContain("Emoji decorativo");
  });

  it("instrui CTA preferencial 'salva esse post' (45% dos posts manuais)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("salva esse post");
    expect(prompt).toContain("45%");
  });

  it("permite ausência de CTA quando o conteúdo é auto-suficiente (33% sem CTA)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("Sem CTA");
    expect(prompt).toContain("33%");
  });

  it("instrui hashtags em português (não inglês genérico)", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("PORTUGUÊS BRASILEIRO");
    expect(prompt).toContain("IDIOMA DAS HASHTAGS");
  });

  it("instrui tamanho de legenda diferente por formato", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("ALVO DE TAMANHO DE LEGENDA POR FORMATO");
    expect(prompt).toContain("200-400 caracteres");
    expect(prompt).toContain("500-1800 caracteres");
  });

  it("M-233: prompts de geração e refino não pedem mais que 5 hashtags", () => {
    for (const prompt of [
      buildSystemPrompt(baseConfig),
      buildRefineSystemPrompt(baseConfig),
    ]) {
      expect(prompt).toContain("3–5");
      expect(prompt).not.toMatch(/3[–-][6-9] (hashtags|of them)|hard-caps at [6-9]/);
    }
  });

  it("injeta hashtag de identidade quando SIGNATURE_HASHTAG está configurada", () => {
    const orig = process.env.SIGNATURE_HASHTAG;
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    try {
      const prompt = buildSystemPrompt(baseConfig);
      expect(prompt).toContain("#iadescomplicada");
      expect(prompt).toContain("HASHTAG DE IDENTIDADE OBRIGATÓRIA");
    } finally {
      if (orig === undefined) delete process.env.SIGNATURE_HASHTAG;
      else process.env.SIGNATURE_HASHTAG = orig;
    }
  });

  it("NÃO injeta hashtag de identidade quando SIGNATURE_HASHTAG está ausente", () => {
    const orig = process.env.SIGNATURE_HASHTAG;
    delete process.env.SIGNATURE_HASHTAG;
    try {
      const prompt = buildSystemPrompt(baseConfig);
      expect(prompt).not.toContain("HASHTAG DE IDENTIDADE OBRIGATÓRIA");
    } finally {
      if (orig !== undefined) process.env.SIGNATURE_HASHTAG = orig;
    }
  });
});
