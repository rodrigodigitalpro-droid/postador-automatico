// src/generation/script-writer.ts
//
// ============================================================
// M-53 — ROTEIRISTA credit-aware (gerador de roteiros de vídeo)
//
// Porta o protótipo APROVADO (Desktop/reel-teste/roteirista_proto.py) para o
// motor. Sintetiza os MÉTODOS PÚBLICOS de Hormozi/Schwartz/Halbert/Ogilvy NA
// VOZ do dono da conta (ex.: @inteligenciafelix), SEM impersonar/citar esses
// copywriters no conteúdo. Pesquisa material real de IA (Gemini com GOOGLE
// SEARCH GROUNDING) e produz N cenas.
//
// v2 (Roteirista v2): o roteiro VARIA DE FORMATO (ScriptFormat):
//   ferramentas → gancho → 3 IAs REAIS nomeadas → payoff → cta (original)
//   tutorial    → gancho → passo-a-passo de 1 ferramenta/processo → payoff → cta
//   erro        → gancho (erro comum) → custo → jeito certo → cta
//   mito        → gancho (mito) → verdade → o que fazer → cta
//   noticia     → gancho (notícia ATUAL) → contexto → leitura do dono → cta
// Em TODOS: UM vídeo COESO (HOOK → BODY → CTA) — gancho afiado (HOOK TEST) no
// início, corpo de puro valor com falas CONECTADAS (sem CTA/follow/interação no
// meio) e a ÚNICA CTA de engajamento na cena final + b-roll concreto por cena.
// "tools" só faz sentido em ferramentas/tutorial.
//
// O planejador (planScenes) dimensiona DURAÇÃO da Cena 1 e nº de cenas pelo
// orçamento disponível (Omni Flash 9:16). Modelo real: Cena 1 pela tabela base
// (text-to-video, sem referência); Cenas 2..N = 20 créditos FLAT cada
// (encadeadas COM referência de avatar — o que o Flow cobra de fato). A DURAÇÃO
// das Cenas 2..N é HERDADA da Cena 1 (no modo referência, o Flow gera a cena
// nova "com base no elemento", herdando a duração da cena de referência): se a
// Cena 1 tem 10s, TODAS as cenas saem com 10s. O custo de referência (20) é
// FLAT, independente da duração herdada.
//
// PARSE ROBUSTO: o grounding do Gemini não combina com responseMimeType JSON
// (mesma restrição do market-intel). Por isso fazemos DUAS chamadas:
//   1) GROUNDED — pesquisa o tema atual + 3 ferramentas reais (texto/markdown).
//   2) ESTRUTURAÇÃO — segunda chamada (sem grounding, JSON mode) que transforma
//      a pesquisa no roteiro tipado VideoScript.
// Se a estruturação falhar, caímos no parser tolerante de markdown.
// ============================================================

import { GoogleGenerativeAI, type Tool } from "@google/generative-ai";
import { detectHardSlopInText } from "./anti-slop-guard.js";

/** Modelo do roteirista (override por env). gemini-2.5-flash aceita grounding 2.x. */
const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/** Liga/desliga o grounding (mesma convenção do market-intel). */
const GROUNDING_ENABLED = !["0", "false", "off"].includes(
  (process.env.SCRIPT_WRITER_GROUNDING ?? "on").toLowerCase()
);

// ============================================================
// TABELA DE CRÉDITOS — Omni Flash 9:16 (confirmada nas telas do protótipo)
// Chave = duração da cena em segundos; valor = créditos por cena.
// Usada APENAS para a Cena 1 (text-to-video, sem referência de avatar).
// ============================================================
export const CREDIT_COST: Record<number, number> = {
  4: 7,
  6: 10,
  8: 12,
  10: 15,
};

/**
 * Custo real de cenas encadeadas COM REFERÊNCIA (Cenas 2..N).
 *
 * Quando a cena anterior é usada como referência para manter o avatar
 * consistente, o Google Flow cobra 20 créditos/cena FLAT (Omni Flash, 9:16, x1
 * — confirmado em screenshot: "20 créditos"), INDEPENDENTE da duração. A
 * DURAÇÃO da cena nova é gerada "com base no elemento", ou seja, é HERDADA da
 * cena de referência (a Cena 1) — não há 8s fixo. Isso é DIFERENTE da tabela
 * base de text-to-video:
 *   CREDIT_COST[10] = 15  ← text-to-video sem referência (Cena 1)
 *   REFERENCE_SCENE_COST = 20  ← encadeado COM referência, FLAT (avatar consistente)
 */
export const REFERENCE_SCENE_COST = 20;

/** Palavras de FALA por cena (~2.7 palavras/seg) — guia o tamanho da narração. */
const WORDS_PER_DURATION: Record<number, number> = {
  4: 11,
  6: 16,
  8: 22,
  10: 28,
};

/** Orçamento mensal padrão de créditos (em código; override por conta no banco). */
export const DEFAULT_MONTHLY_CREDIT_BUDGET = 1000;

/** Vídeos planejados por mês (~2-3 reels de avatar/semana). */
export const DEFAULT_VIDEOS_PER_MONTH = 10;

/** Piso de orçamento por vídeo — abaixo disso não rende um roteiro decente. */
export const MIN_PER_VIDEO_BUDGET = 60;

/** Durações candidatas, da mais LONGA pra mais curta (preferimos mais conteúdo). */
const DURATIONS = [10, 8, 6, 4] as const;

/** Nº de cenas candidato (precisa de 6-8: hook + 3 IAs + payoff + CTA). */
const SCENE_COUNTS = [8, 7, 6] as const;

/**
 * Formato editorial do roteiro. Varia a ESTRUTURA do conteúdo (MELHORIA 1):
 * - ferramentas: gancho → 3 ferramentas REAIS nomeadas → payoff → cta (original).
 * - tutorial:    gancho → passo-a-passo de UMA ferramenta/processo → payoff → cta.
 * - erro:        gancho (o erro comum) → por que acontece/custo → o jeito certo → cta.
 * - mito:        gancho (o mito) → a verdade com evidência → o que fazer → cta.
 * - noticia:     gancho (notícia/lançamento ATUAL) → contexto → leitura do dono → cta.
 */
export type ScriptFormat =
  | "ferramentas"
  | "tutorial"
  | "erro"
  | "mito"
  | "noticia";

/** Ordem da ROTAÇÃO determinística de formatos (formatos[scriptsThisMonth % 5]). */
export const SCRIPT_FORMATS: readonly ScriptFormat[] = [
  "ferramentas",
  "tutorial",
  "erro",
  "mito",
  "noticia",
] as const;

/** Formato padrão quando nenhum é informado nem rotacionado. */
export const DEFAULT_SCRIPT_FORMAT: ScriptFormat = "ferramentas";

/**
 * Papel de cada cena na estrutura. O conjunto de rótulos varia por formato
 * (ex.: "ferramenta" em ferramentas, "passo" em tutorial, "ponto" nos demais).
 * Tipado como string livre para não amarrar a UI/render a um enum fechado —
 * normalizeRole abaixo restringe ao vocabulário conhecido por formato.
 */
export type SceneRole = string;

/** Vocabulário de rótulos de cena por formato (gancho/cta em comum). */
const ROLE_VOCABULARY: Record<ScriptFormat, readonly string[]> = {
  ferramentas: ["gancho", "ferramenta", "payoff", "cta"],
  tutorial: ["gancho", "passo", "payoff", "cta"],
  erro: ["gancho", "ponto", "payoff", "cta"],
  mito: ["gancho", "ponto", "payoff", "cta"],
  noticia: ["gancho", "ponto", "payoff", "cta"],
};

/** Rótulo "do meio" de cada formato (o que se repete entre gancho e payoff). */
const MIDDLE_ROLE: Record<ScriptFormat, string> = {
  ferramentas: "ferramenta",
  tutorial: "passo",
  erro: "ponto",
  mito: "ponto",
  noticia: "ponto",
};

/** Uma cena do roteiro, pronta para virar um clipe no Flow. */
export interface VideoScene {
  /** Papel na estrutura (gancho / ferramenta / payoff / cta). */
  role: SceneRole;
  /** Duração da cena em segundos. */
  durationS: number;
  /** Fala em PT-BR (texto que o avatar narra). */
  fala: string;
  /** Cenário (descrição do ambiente). */
  cenario: string;
  /** Enquadramento + movimento de câmera. */
  camera: string;
  /** Figurino (travado entre cenas). */
  roupa: string;
  /** Iluminação. */
  iluminacao: string;
  /** Microfone. */
  mic: string;
  /** B-roll que o motor encaixa. */
  broll: string;
  /** Prompt pronto pro Flow (inglês, com a fala em PT-BR entre aspas). */
  flowPrompt: string;
}

/** Ferramenta de IA nomeada no roteiro (recompensa do CTA). */
export interface ScriptTool {
  name: string;
  url: string;
}

/** Roteiro de vídeo completo, tipado. */
export interface VideoScript {
  /** Tema/tendência escolhida. */
  topic: string;
  /**
   * M-54 (doutrina @odanilogato) — frase-âncora do HOOK: 5-9 palavras, CAIXA
   * ALTA, promessa/choque/pergunta. Vira a TARJA VERMELHA dos 0-3s do reel.
   */
  hookFrase: string;
  /** Formato editorial usado (ferramentas | tutorial | erro | mito | noticia). */
  format: ScriptFormat;
  /** Nº de cenas. */
  sceneCount: number;
  /**
   * Duração de cada cena em segundos. TODAS as cenas têm essa duração: a Cena 1
   * é text-to-video em sceneDurationS; as Cenas 2..N HERDAM essa duração da Cena
   * 1 (modo referência "com base no elemento"). Duração total = sceneCount ×
   * sceneDurationS.
   */
  sceneDurationS: number;
  /**
   * Créditos estimados deste roteiro usando o modelo real do Flow:
   *   CREDIT_COST[sceneDurationS] (Cena 1) + (sceneCount - 1) × REFERENCE_SCENE_COST (Cenas 2..N).
   * O custo de referência (20) é FLAT, independente da duração herdada; logo
   * mudar sceneDurationS NÃO muda o custo das Cenas 2..N. Nunca subestima.
   */
  creditsEstimated: number;
  /** Cenas (ordenadas: gancho → cenas do meio → payoff → cta). */
  scenes: VideoScene[];
  /**
   * Ferramentas reais nomeadas + links oficiais. SÓ faz sentido em "ferramentas"
   * (3) e, eventualmente, "tutorial" (1). Pode vir VAZIO nos demais formatos.
   */
  tools: ScriptTool[];
  /**
   * ROTEIRO EM LOOP (seamless loop) — registra o modo usado. ORTOGONAL ao
   * formato: quando true, o roteiro foi escrito pra dar sensação de loop contínuo
   * (a última fala emenda na primeira no replay automático). Default false.
   */
  loop: boolean;
}

/** Plano de cenas dimensionado pelo orçamento. */
export interface ScenePlan {
  sceneCount: number;
  sceneDurationS: number;
  creditsEstimated: number;
}

/**
 * Bloco de LINKS REAIS para a LEGENDA do reel (caminho HONESTO do CTA).
 *
 * O CTA do roteiro fala "os links estão na legenda" — esta função monta a seção
 * que materializa essa promessa a partir das ferramentas REAIS do roteiro. SÓ
 * inclui ferramentas que têm um link REAL e não-vazio (nunca fabrica URL); se
 * nenhuma tiver link, devolve "" (CTA puramente de engajamento, sem prometer
 * link em lugar nenhum).
 *
 * Formato (espelha o pedido do produto):
 *   🔗 Ferramentas do vídeo:
 *   • <nome> → <link>
 *
 * Uso: APENDE este bloco à legenda do post de vídeo (talking-head). Hoje a
 * legenda do Roteirista é montada manualmente (copiar do painel /roteiros — ver
 * web/components/script-list.tsx, buildFullText), então esta função é a fonte
 * única de verdade do bloco de links, pronta para ser concatenada onde a legenda
 * final for assemblada.
 */
export function buildCaptionLinksBlock(tools: ScriptTool[]): string {
  const withLinks = (tools ?? []).filter(
    (t) => t && t.name?.trim() && t.url?.trim()
  );
  if (withLinks.length === 0) return "";
  const lines = withLinks.map((t) => `• ${t.name.trim()} → ${t.url.trim()}`);
  return ["🔗 Ferramentas do vídeo:", ...lines].join("\n");
}

/**
 * Dado um orçamento de créditos, escolhe a combinação (duração-cena1, nº-cenas)
 * que cabe no orçamento usando o MODELO REAL de custo do Flow:
 *
 *   Custo real = CREDIT_COST[dur] (Cena 1, text-to-video sem referência)
 *              + (n - 1) × REFERENCE_SCENE_COST (Cenas 2..N, FLAT, com referência)
 *
 * Itera a duração da Cena 1 (10→4s) e, para cada uma, o nº de cenas (8→6);
 * retorna a primeira combinação cujo custo REAL cabe no orçamento.
 * Fallback: 6 cenas × Cena1-4s (o roteiro mais barato possível).
 *
 * Nota: sceneDurationS é a duração de TODAS as cenas (4-10s). As Cenas 2..N
 * HERDAM a duração da Cena 1 (modo referência), então duração total =
 * sceneCount × sceneDurationS. O custo de referência (20) é FLAT — a duração
 * herdada não afeta o custo das Cenas 2..N.
 */
export function planScenes(budgetCredits: number): ScenePlan {
  for (const dur of DURATIONS) {
    for (const n of SCENE_COUNTS) {
      // Modelo real: Cena 1 pela tabela base, Cenas 2..N a REFERENCE_SCENE_COST cada.
      const cost = CREDIT_COST[dur] + (n - 1) * REFERENCE_SCENE_COST;
      if (cost <= budgetCredits) {
        return { sceneCount: n, sceneDurationS: dur, creditsEstimated: cost };
      }
    }
  }
  // Orçamento apertado demais: roteiro mínimo (6 cenas, Cena1 em 4s).
  const fallbackCost = CREDIT_COST[4] + (6 - 1) * REFERENCE_SCENE_COST;
  return {
    sceneCount: 6,
    sceneDurationS: 4,
    creditsEstimated: fallbackCost,
  };
}

// ============================================================
// PROMPTS — portados do protótipo (regra anti-impersonação inclusa).
// ============================================================

/** Regra anti-impersonação (repetida nos dois prompts — é o ponto sensível). */
const ANTI_IMPERSONATION =
  "Você sintetiza os MÉTODOS PÚBLICOS de copywriting de Alex Hormozi (gancho + " +
  "valor em série + ímã de captura), Eugene Schwartz (nível de consciência da " +
  "audiência) e Gary Halbert/David Ogilvy (clareza e punch). NUNCA cite, nomeie " +
  "nem impersone esses copywriters no conteúdo do roteiro — use apenas as TÉCNICAS, " +
  "na voz do criador. O conteúdo é do criador, não deles.";

/**
 * Prompt da 1ª chamada (GROUNDED): pesquisa o material atual e real para o
 * formato pedido. O QUE se pesquisa muda por formato (MELHORIA 1):
 *   - ferramentas → 1 tendência + 3 ferramentas reais (com links).
 *   - tutorial    → 1 ferramenta/processo real + passos práticos.
 *   - erro/mito   → 1 erro comum / 1 mito difundido no nicho + a correção.
 *   - noticia     → 1 notícia/lançamento ATUAL de IA (com fonte/link).
 */
function buildResearchPrompt(
  niche: string,
  instagramHandle: string,
  format: ScriptFormat
): string {
  const head = [
    `Você é pesquisador de tendências de ${niche} para conteúdo de Instagram do criador @${instagramHandle}.`,
    `USE A BUSCA (Google Search) para encontrar material ATUAL e real dentro do nicho "${niche}".`,
    "",
  ];
  const byFormat: Record<ScriptFormat, string[]> = {
    ferramentas: [
      "Encontre uma TENDÊNCIA ATUAL e útil pro dia a dia e 3 FERRAMENTAS REAIS",
      "(nomes verdadeiros, links oficiais) com diferenciais claros e verificáveis.",
      "",
      "Responda em markdown simples:",
      "TENDÊNCIA: <uma frase descrevendo a tendência atual>",
      "FERRAMENTA 1: <nome> | <link oficial> | <diferencial em 1 frase>",
      "FERRAMENTA 2: <nome> | <link oficial> | <diferencial em 1 frase>",
      "FERRAMENTA 3: <nome> | <link oficial> | <diferencial em 1 frase>",
    ],
    tutorial: [
      "Escolha UMA ferramenta/processo REAL e atual e levante o passo-a-passo prático",
      "(3 a 5 passos concretos) para um resultado útil no dia a dia.",
      "",
      "Responda em markdown simples:",
      "FERRAMENTA: <nome> | <link oficial> | <o que ela resolve em 1 frase>",
      "OBJETIVO: <o resultado prático que o tutorial entrega>",
      "PASSO 1: <ação concreta>",
      "PASSO 2: <ação concreta>",
      "PASSO 3: <ação concreta>",
      "PASSO 4 (opcional): <ação concreta>",
    ],
    erro: [
      "Identifique UM erro COMUM e específico que pessoas do nicho cometem,",
      "por que ele acontece, qual o custo/prejuízo, e o jeito CERTO de fazer.",
      "",
      "Responda em markdown simples:",
      "ERRO: <o erro comum em 1 frase específica>",
      "POR QUE ACONTECE: <causa/razão em 1 frase>",
      "CUSTO: <o prejuízo concreto — tempo/dinheiro/resultado>",
      "JEITO CERTO: <a forma correta em 1-2 frases práticas>",
    ],
    mito: [
      "Identifique UM mito difundido e específico do nicho, a VERDADE com",
      "evidência/explicação, e o que fazer na prática.",
      "",
      "Responda em markdown simples:",
      "MITO: <o mito difundido em 1 frase específica>",
      "VERDADE: <a verdade com evidência/explicação em 1-2 frases>",
      "NA PRÁTICA: <o que fazer de fato em 1-2 frases>",
    ],
    noticia: [
      "Encontre UMA notícia ou LANÇAMENTO ATUAL e real de IA (recente, com fonte),",
      "relevante pro nicho. Traga o contexto suficiente pro criador opinar.",
      "",
      "Responda em markdown simples:",
      "NOTÍCIA: <a notícia/lançamento atual em 1 frase> | <link/fonte>",
      "CONTEXTO: <o que mudou e por que importa em 1-2 frases>",
      "IMPACTO: <como isso afeta quem está no nicho em 1 frase>",
    ],
  };
  return [...head, ...byFormat[format]].join("\n");
}

/**
 * Placeholder de pesquisa por formato quando o grounding falha (degradação
 * graciosa): o modelo usa o próprio conhecimento para preencher o material.
 */
const RESEARCH_FALLBACK: Record<ScriptFormat, (niche: string) => string> = {
  ferramentas: (niche) =>
    `TENDÊNCIA: ferramentas de ${niche} úteis no dia a dia. Escolha 3 ferramentas REAIS, atuais e gratuitas/freemium, com links oficiais.`,
  tutorial: (niche) =>
    `OBJETIVO: um resultado prático e útil em ${niche}. Escolha UMA ferramenta/processo real e descreva 3-4 passos concretos.`,
  erro: (niche) =>
    `ERRO: um erro comum e específico que pessoas de ${niche} cometem. Explique por que acontece, o custo, e o jeito certo.`,
  mito: (niche) =>
    `MITO: um mito difundido e específico em ${niche}. Traga a verdade com explicação e o que fazer na prática.`,
  noticia: (niche) =>
    `NOTÍCIA: um lançamento ou novidade recente de IA relevante para ${niche}. Dê contexto suficiente para o criador opinar.`,
};

/**
 * M-54 — beats da DOUTRINA @odanilogato comuns a TODOS os formatos. O roteiro é
 * UM ÚNICO vídeo COESO (HOOK → BODY → CTA, nessa ordem): retenção via loop aberto
 * no gancho, corpo de PURO VALOR com falas CONECTADAS (cada cena emenda na
 * próxima), e a ÚNICA CTA na cena final (seguir + "links na legenda" quando houver
 * ferramentas reais; senão engajamento puro). NUNCA "link na bio". PROIBIDO
 * qualquer CTA/follow/comando de interação fora da cena final (role "cta").
 */
const DOUTRINA_BEATS = [
  "BEATS DA DOUTRINA (aplicar em TODO formato, encaixados nas falas das cenas):",
  '- O ROTEIRO É UM ÚNICO VÍDEO COESO: somando todas as cenas, a estrutura é HOOK → BODY → CTA, NESSA ordem. Não é uma colagem de posts independentes.',
  '- LOOP ABERTO já na Cena 1 (role "gancho"): prometa um payoff que só fecha no fim ("fica até o fim que a última é a melhor"). Loop aberto é técnica de HOOK, NÃO é CTA — a Cena 1 NÃO pede nenhuma ação.',
  "- COESÃO: cada fala EMENDA na próxima com transição natural (\"agora que você viu o X, vem o segundo...\", \"e não para por aí...\") — soa como UM vídeo só, nunca cenas soltas.",
  "- EMPILHAMENTO (reformulado: valor + conexão, SEM pedido de ação): cada cena do meio entrega 1 item/ideia com PROVA concreta (número, ferramenta nomeada ou passo preciso) E costura na cena seguinte. É a lista salvável construída como narrativa contínua.",
  '- PROIBIDO nas cenas do MEIO (body): QUALQUER CTA, follow ("me segue"/"se inscreve") ou comando de interação ("salva esse"/"comenta"/"pausa e anota"/"manda pra quem precisa"). O meio é SÓ VALOR conectado.',
  '- CTA ÚNICA e APENAS na Cena final (role "cta"): (a) seguir ("me segue, posto todo dia") + (b) SE o vídeo cita ferramentas/recursos com LINKS REAIS (há "tools"), aponte pra legenda ("os links estão na legenda"); SENÃO engajamento puro (salva/comenta). NUNCA prometa "link na bio"/"link no perfil"/"tá na bio" (a conta NÃO controla a bio); NUNCA prometa enviar material por DM/comentário; NUNCA invente URL.',
].join("\n");

/** Descrição da estrutura por formato (MELHORIA 1) — usada no prompt. */
const FORMAT_STRUCTURE: Record<ScriptFormat, string> = {
  ferramentas: [
    "FORMATO = FERRAMENTAS (LISTA SALVÁVEL — empilhe os itens numa narrativa CONTÍNUA):",
    '- Cena 1 (role "gancho") = GANCHO afiado + promessa + LOOP ABERTO ("anota porque a última é a melhor"). SEM CTA/follow/interação aqui (loop aberto é hook, não pedido de ação).',
    '- Cenas do meio (role "ferramenta", 1 por cena) = NOMEAR e explicar o diferencial CONCRETO de UMA ferramenta REAL por cena (empilhe 6 a 12 itens quando o nº de cenas permitir). Cada fala EMENDA na próxima ("a primeira já te economiza X; agora a segunda...") — é PURO VALOR conectado, SEM nenhuma CTA, follow ou comando de interação ("salva"/"comenta"/"me segue").',
    '- Penúltima (role "payoff") = recapitula o valor (o que a pessoa ganha) + fecha o loop aberto. Ainda SEM CTA.',
    '- Última (role "cta") = a ÚNICA CTA do vídeo: seguir ("posto isso todo dia") + como há ferramentas REAIS com link, diga "os links estão na legenda"; e comente qual vai testar primeiro, salve. NUNCA "link na bio"; NUNCA invente URL.',
    "As ferramentas JÁ foram nomeadas no vídeo — esse é o valor; e os links reais vão na legenda do post.",
  ].join("\n"),
  tutorial: [
    "FORMATO = TUTORIAL (passo-a-passo de UMA ferramenta/processo, como UM fluxo só):",
    '- Cena 1 (role "gancho") = GANCHO afiado: o resultado prático que a pessoa vai conseguir. SEM CTA/follow/interação.',
    '- Cenas do meio (role "passo", 1 por cena) = UM passo prático e acionável por cena, na ordem, cada um EMENDANDO no próximo ("feito isso, o próximo passo é..."). PURO VALOR conectado — SEM nenhuma CTA, follow ou comando de interação.',
    '- Penúltima (role "payoff") = recapitula o resultado final (o que ela acabou de aprender a fazer). Ainda SEM CTA.',
    '- Última (role "cta") = a ÚNICA CTA: comente se vai testar, salve pra fazer depois e siga.',
  ].join("\n"),
  erro: [
    "FORMATO = ERRO (o erro comum → o jeito certo, num raciocínio só):",
    '- Cena 1 (role "gancho") = GANCHO afiado: nomeie o ERRO comum e específico. SEM CTA/follow/interação.',
    '- Cenas do meio (role "ponto") = por que o erro acontece e o CUSTO dele, depois o JEITO CERTO de fazer, cada cena emendando na próxima. PURO VALOR conectado — SEM nenhuma CTA, follow ou comando de interação.',
    '- Penúltima (role "payoff") = recapitula o ganho de fazer do jeito certo. Ainda SEM CTA.',
    '- Última (role "cta") = a ÚNICA CTA: comente se já cometeu esse erro, salve e siga.',
  ].join("\n"),
  mito: [
    "FORMATO = MITO (o mito → a verdade, num argumento contínuo):",
    '- Cena 1 (role "gancho") = GANCHO afiado: enuncie o MITO difundido e específico. SEM CTA/follow/interação.',
    '- Cenas do meio (role "ponto") = a VERDADE com evidência/explicação, depois o que fazer NA PRÁTICA, cada cena emendando na próxima. PURO VALOR conectado — SEM nenhuma CTA, follow ou comando de interação.',
    '- Penúltima (role "payoff") = recapitula a virada de chave (o que muda ao saber a verdade). Ainda SEM CTA.',
    '- Última (role "cta") = a ÚNICA CTA: comente se acreditava nesse mito, salve e siga.',
  ].join("\n"),
  noticia: [
    "FORMATO = NOTÍCIA (lançamento/notícia ATUAL de IA + sua leitura, numa fala só):",
    '- Cena 1 (role "gancho") = GANCHO afiado: a NOTÍCIA/lançamento atual, com a informação mais forte na frente. SEM CTA/follow/interação.',
    '- Cenas do meio (role "ponto") = CONTEXTO (o que mudou e por que importa) e a SUA LEITURA/opinião na voz do dono, cada cena emendando na próxima. PURO VALOR conectado — SEM nenhuma CTA, follow ou comando de interação.',
    '- Penúltima (role "payoff") = o que isso significa na prática pra quem está no nicho. Ainda SEM CTA.',
    '- Última (role "cta") = a ÚNICA CTA: comente o que achou da notícia, salve e siga.',
  ].join("\n"),
};

/**
 * ROTEIRO EM LOOP (seamless loop) — bloco de instrução ORTOGONAL ao formato,
 * injetado no prompt de estruturação SOMENTE quando `loop` está ligado. O loop é
 * semântico/verbal: a última fala (cena "cta") emenda na primeira (cena "gancho")
 * no replay automático, SEM quebrar a coesão nem repetir a CTA. Quando desligado,
 * NADA muda (comportamento atual).
 */
const LOOP_INSTRUCTION =
  'FORMATO EM LOOP (ligado) — LOOP PERFEITO (emenda gramatical no replay): a ÚLTIMA fala (cena role "cta") e a PRIMEIRA fala (cena role "gancho") devem formar UMA ÚNICA FRASE CONTÍNUA que dá a volta. A fala final TERMINA com uma oração ABERTA / conector pendurado (ex.: "...porque", "...assim que", "...e é por isso que", "...só não esquece que", "...lembra que") que emenda DIRETO nas primeiras palavras da Cena 1 — de modo que, no replay automático, [fim da última fala] + [início da Cena 1] se leiam como UMA frase só, sem corte e fazendo sentido. NÃO é eco temático (repetir uma palavra no fim): é EMENDA GRAMATICAL real — a Cena 1 COMPLETA a oração que a última fala deixou aberta. TESTE OBRIGATÓRIO: ler em voz alta a última fala seguida IMEDIATAMENTE da fala da Cena 1 tem que fluir como fala contínua e natural. A Cena 1 ainda precisa ser uma ABERTURA FORTE e autônoma pra quem vê pela 1ª vez (passa no HOOK TEST) E ao mesmo tempo completar a oração aberta do fim. A ÚNICA CTA (seguir + "os links estão na legenda" se houver tools + comentar/salvar) vem ANTES do gancho de emenda, dentro da mesma cena final; o conector de loop é o ÚLTIMO pedaço da fala — nunca uma CTA a mais, nunca no meio. Exemplo: Cena 1 = "Quando você comete esses erros, você perde clientes." / fala final = "...comenta e compartilha com um amigo, assim você não esquece que..." → no loop emenda: "...você não esquece que quando você comete esses erros, você perde clientes."';

/** Linha do JSON "tools" por formato (vazio nos formatos que não usam). */
const TOOLS_INSTRUCTION: Record<ScriptFormat, string> = {
  ferramentas:
    '"tools" deve listar as 3 ferramentas REAIS nomeadas no vídeo (name + link oficial).',
  tutorial:
    '"tools" pode listar a 1 ferramenta usada no tutorial (name + link oficial) ou ficar [] se não houver uma ferramenta específica.',
  erro: '"tools" deve ser [] (este formato não recomenda ferramentas).',
  mito: '"tools" deve ser [] (este formato não recomenda ferramentas).',
  noticia:
    '"tools" pode ser [] ou conter no máximo 1 referência (o produto/serviço da notícia, com link da fonte).',
};

/** Ordem dos roles que o modelo deve seguir, dado o formato e o nº de cenas. */
function roleOrder(format: ScriptFormat, sceneCount: number): string {
  const middle = MIDDLE_ROLE[format];
  const middleCount = Math.max(1, sceneCount - 3); // gancho + payoff + cta = 3 fixas
  const roles = [
    "gancho",
    ...Array<string>(middleCount).fill(middle),
    "payoff",
    "cta",
  ];
  return roles.join(", ");
}

/**
 * Prompt da 2ª chamada (ESTRUTURAÇÃO em JSON): transforma a pesquisa no roteiro
 * tipado, variando a ESTRUTURA pelo formato (MELHORIA 1). Mantém identidade
 * visual TRAVADA e prompt pronto pro Flow por cena. Sempre: UM vídeo COESO
 * (HOOK → BODY → CTA) com gancho afiado no início (MELHORIA 3), corpo de puro
 * valor com falas CONECTADAS (sem CTA/follow/interação no meio) + a ÚNICA CTA na
 * cena final + b-roll concreto (MELHORIA 2).
 *
 * Duração: TODAS as cenas têm durationS (as Cenas 2..N herdam a duração da Cena
 * 1 no modo referência). flowPrompt: COMPLETO só na Cena 1; nas Cenas 2..N é
 * SÓ A FALA (essas cenas são geradas referenciando a anterior + colando a fala).
 */
function buildScriptPrompt(
  niche: string,
  instagramHandle: string,
  research: string,
  sceneCount: number,
  durationS: number,
  format: ScriptFormat,
  loop: boolean,
  recentTopics: string[] = []
): string {
  // Palavras-alvo UNIFORMES: todas as cenas têm a MESMA duração (durationS). As
  // Cenas 2..N herdam a duração da Cena 1 no modo referência (não há 8s fixo).
  const wordTarget = WORDS_PER_DURATION[durationS] ?? 22;
  // ROTEIRO EM LOOP (ortogonal ao formato): só injeta o bloco quando ligado.
  // Quando desligado, a string vazia some do prompt (comportamento atual).
  const loopBlock = loop ? `\n${LOOP_INSTRUCTION}\n` : "";
  // M-70 — ANTI-REPETIÇÃO: lista os temas recentes pra o modelo trazer ângulo e
  // ferramentas DIFERENTES (a rotação só cobre FORMATO, não tópico).
  const antiRepeticao =
    recentTopics.length > 0
      ? `\nANTI-REPETIÇÃO (roteiros RECENTES desta conta — NÃO repita o mesmo tema/ângulo NEM as mesmas ferramentas; escolha ferramentas e abordagem DIFERENTES):\n${recentTopics
          .slice(0, 8)
          .map((t) => `- ${t}`)
          .join("\n")}\n`
      : "";
  return `Você é um ROTEIRISTA-MESTRE de conteúdo orgânico para Instagram Reels.
${ANTI_IMPERSONATION}
Você escreve NA VOZ do criador @${instagramHandle} (nicho: "${niche}", PT-BR, didático, direto, sem termos técnicos).
${antiRepeticao}
PESQUISA (use como base — material atual já levantado para este formato):
"""
${research}
"""

Escreva um roteiro de vídeo com EXATAMENTE ${sceneCount} CENAS, TODAS de ${durationS}s (~${wordTarget} palavras de fala cada). No Flow, a Cena 1 é gerada por texto e as Cenas 2 a ${sceneCount} são geradas SELECIONANDO A CENA ANTERIOR COMO REFERÊNCIA — elas HERDAM a duração da Cena 1, por isso TODAS têm ${durationS}s. Dimensione a fala de CADA cena para ~${wordTarget} palavras.

ESTRUTURA OBRIGATÓRIA DESTE ROTEIRO:
${FORMAT_STRUCTURE[format]}

${DOUTRINA_BEATS}
${loopBlock}
FRASE-ÂNCORA DO HOOK ("hookFrase"): produza TAMBÉM uma frase de 5 a 9 palavras, em CAIXA ALTA, que seja PROMESSA, CHOQUE ou PERGUNTA e passe no HOOK TEST. Ela vira a TARJA VERMELHA dos 0-3s do reel. Sem pontuação final, sem aspas, sem emoji. Ex.: "ANOTA ESTAS 7 IAS GRATUITAS", "VOCÊ ESTÁ USANDO O CHATGPT ERRADO".

Regra comum a TODOS os formatos: o roteiro é UM VÍDEO COESO. O CTA de engajamento (seguir/salvar/comentar) aparece UMA ÚNICA VEZ e SÓ na cena final (role "cta") — é OBRIGATÓRIO lá. PROIBIDO qualquer CTA, follow ("me segue"/"se inscreve") ou comando de interação ("salva esse"/"comenta"/"pausa e anota"/"manda pra quem precisa") nas cenas do gancho e do meio: elas são PURO VALOR com falas que emendam uma na outra. Na cena "cta", SE o vídeo cita ferramentas/recursos com LINKS REAIS (há "tools"), a fala deve apontar pra LEGENDA ("os links estão na legenda") — os links reais entram na legenda do post, não na fala. SENÃO, CTA puramente de engajamento. NUNCA prometa "link na bio"/"link no perfil"/"tá na bio" — a conta NÃO controla a bio (promessa DESONESTA). NUNCA prometa enviar links/material por DM ou comentário — a conta NÃO entrega automático (promessa FALSA). NUNCA invente/fabrique URL. SEM isca/"ímã de captura".

GANCHO AFIADO (Cena 1) — REGRA RÍGIDA (HOOK TEST):
A fala da Cena 1 deve abrir com NÚMERO, TENSÃO ou afirmação ESPECÍFICA — nunca uma pergunta genérica de sim/não ("Quer ser produtivo?"). Ela precisa passar no HOOK TEST: conter PELO MENOS 2 destes 4 elementos → (a) um NÚMERO, (b) uma COISA NOMEADA (ferramenta/produto/lugar concreto), (c) TENSÃO (um problema/erro/risco), (d) DETALHE DE NICHO específico. Ex.: "Você perde 2 horas por dia fazendo isto na mão" (número + tensão), não "Quer economizar tempo?".

B-ROLL CONCRETO POR CENA (obrigatório) — preencha "broll" de CADA cena com uma sugestão CONCRETA do que mostrar na tela: UI do app, screen-recording de uma ação específica, ou cena ilustrativa específica. NUNCA escreva "none", "nenhum" nem deixe vazio.

COPY CONCRETA, não genérica: use resultados específicos e número/tempo quando der (ex.: "escreve um e-mail em 10 segundos", "cria uma arte sem saber design"). EVITE clichês de hype ("incrível", "game changer", "mudar seu jogo", "magia", "vai explodir", "cérebro extra") — credibilidade vale mais que empolgação.

IDENTIDADE VISUAL TRAVADA (idêntica em todas as cenas, pro Flow gerar a mesma pessoa/cena):
homem, barba curta, CAMISETA PRETA LISA, home office moderno (estante desfocada, plantas, luz quente ao fundo),
MICROFONE DE LAPELA na gola, vertical 9:16. Só a fala e o leve movimento de câmera mudam entre as cenas.

"flowPrompt" POR CENA — REGRA RÍGIDA (como o Flow é realmente operado):
- Cena 1 (role "gancho"): "flowPrompt" COMPLETO em INGLÊS, descrevendo a pessoa + cenário + câmera + roupa + luz + microfone E, na parte da fala, use EXATAMENTE o formato: FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: "<a fala>". É o ÚNICO prompt completo do roteiro (a Cena 1 é gerada por texto).
- Cenas 2 a ${sceneCount}: "flowPrompt" deve conter APENAS: FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: "<a fala desta cena>" — NADA MAIS. NÃO repita avatar, cenário, câmera, roupa, luz nem microfone: essas cenas são produzidas SELECIONANDO A CENA ANTERIOR COMO REFERÊNCIA e colando SÓ ESTA FALA. Ex.: FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: "agora a segunda ferramenta é o NotebookLM, que resume PDFs em segundos".

${TOOLS_INSTRUCTION[format]}

Responda APENAS JSON válido (sem markdown, sem texto fora do JSON) neste formato EXATO:
{
  "topic": "<tema/assunto em uma frase>",
  "hookFrase": "<frase-âncora do hook: 5-9 palavras, CAIXA ALTA, promessa/choque/pergunta, sem pontuação final>",
  "scenes": [
    {
      "role": "<um dos rótulos da estrutura acima>",
      "fala": "<fala em PT-BR, ~${wordTarget} palavras>",
      "cenario": "<descrição do ambiente>",
      "camera": "<enquadramento + movimento>",
      "roupa": "camiseta preta lisa",
      "iluminacao": "<descrição da luz>",
      "mic": "lapela",
      "broll": "<sugestão CONCRETA de b-roll desta cena — NUNCA 'none'>",
      "flowPrompt": "<Cena 1: prompt COMPLETO em INGLÊS com pessoa+cenário+câmera+roupa+luz+mic e FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: \"<fala>\". Cenas 2..N: APENAS FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA: \"<fala>\", sem avatar/cenário/câmera>"
    }
  ],
  "tools": []
}
O array "scenes" deve ter EXATAMENTE ${sceneCount} itens, com role nesta ordem: ${roleOrder(format, sceneCount)}.`;
}

// ============================================================
// PARSING — JSON tolerante (mesma técnica do gemini-client).
// ============================================================

function getGenAI(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY env var is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

/** Limpa fences de markdown e isola o maior bloco {...} plausível. */
function extractJsonObject(raw: string): unknown {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\n?/i, "")
    .replace(/\n?```$/i, "")
    .trim();
  try {
    return JSON.parse(text);
  } catch {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first === -1 || last === -1 || last <= first) {
      throw new Error(`roteiro: JSON inválido: ${text.slice(0, 200)}`);
    }
    return JSON.parse(text.slice(first, last + 1));
  }
}

/**
 * Normaliza um role textual no vocabulário do FORMATO (gancho/payoff/cta sempre;
 * o rótulo "do meio" varia por formato). Default = rótulo do meio do formato
 * (ferramenta/passo/ponto) quando o valor não bate com nada conhecido.
 */
function normalizeRole(value: unknown, format: ScriptFormat): SceneRole {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (v === "gancho" || v === "hook") return "gancho";
  if (v === "payoff") return "payoff";
  if (v === "cta") return "cta";
  // Aceita o rótulo do meio de QUALQUER formato (tolerante) e devolve o canônico.
  if (ROLE_VOCABULARY[format].includes(v)) return v;
  if (v === "ferramenta" || v === "passo" || v === "ponto") return v;
  return MIDDLE_ROLE[format];
}

/** String segura (trim) com fallback. */
function str(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/**
 * M-54 — normaliza a frase-âncora do HOOK: CAIXA ALTA, sem aspas/markdown, sem
 * pontuação final, no máx. ~9 palavras. Fallback: deriva da 1ª fala do roteiro.
 * Nunca devolve vazio (a tarja vermelha precisa de texto).
 */
function normalizeHookFrase(value: unknown, fallbackText: string): string {
  const raw = str(value);
  const source = raw || fallbackText;
  const cleaned = source
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\*\*|\*|`/g, "")
    .trim();
  if (!cleaned) return "FICA ATÉ O FIM";
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 9);
  return (
    words
      .join(" ")
      .toUpperCase()
      .replace(/[.!?…,;:\s]+$/u, "")
      .trim() || "FICA ATÉ O FIM"
  );
}

/**
 * MELHORIA 2 — b-roll por cena: garante uma sugestão concreta. Se a IA devolver
 * vazio ou uma não-sugestão ("none"/"nenhum"/"n/a"), cai num fallback útil em vez
 * de deixar a tela "sem b-roll".
 */
function normalizeBroll(value: unknown): string {
  const v = str(value);
  const lowered = v.toLowerCase();
  if (
    !v ||
    lowered === "none" ||
    lowered === "nenhum" ||
    lowered === "n/a" ||
    lowered === "na" ||
    lowered === "-"
  ) {
    return "Screen-recording da ação descrita na fala (UI do app / tela do processo)";
  }
  return v;
}

/**
 * Converte o objeto cru da IA em VideoScript validado e completo. Preenche
 * campos faltantes com defaults da identidade visual TRAVADA (nunca lança por
 * campo ausente — só por estrutura totalmente quebrada).
 */
function toVideoScript(
  parsed: unknown,
  durationS: number,
  topicFallback: string,
  format: ScriptFormat,
  loop: boolean
): VideoScript {
  const obj = (parsed ?? {}) as Record<string, unknown>;
  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  if (rawScenes.length === 0) {
    throw new Error("roteiro: nenhuma cena na resposta da IA");
  }

  const scenes: VideoScene[] = rawScenes.map((s) => {
    const rec = (s ?? {}) as Record<string, unknown>;
    return {
      role: normalizeRole(rec.role, format),
      durationS,
      fala: str(rec.fala),
      cenario: str(
        rec.cenario,
        "Home office moderno (estante desfocada, plantas, luz quente ao fundo)"
      ),
      camera: str(rec.camera, "Enquadramento médio-próximo, leve movimento de câmera"),
      roupa: str(rec.roupa, "camiseta preta lisa"),
      iluminacao: str(rec.iluminacao, "Luz quente ao fundo, frontal suave"),
      mic: str(rec.mic, "lapela"),
      // MELHORIA 2: b-roll nunca "none"/vazio — fallback concreto se a IA falhar.
      broll: normalizeBroll(rec.broll),
      flowPrompt: str(rec.flowPrompt),
    };
  });

  // tools só faz sentido em ferramentas/tutorial — pode vir vazio nos demais.
  const rawTools = Array.isArray(obj.tools) ? obj.tools : [];
  const tools: ScriptTool[] = rawTools
    .map((t) => {
      const rec = (t ?? {}) as Record<string, unknown>;
      return { name: str(rec.name), url: str(rec.url) };
    })
    .filter((t) => t.name.length > 0);

  const sceneCount = scenes.length;
  return {
    topic: str(obj.topic, topicFallback),
    // M-54: frase-âncora do hook (fallback: 1ª fala do roteiro).
    hookFrase: normalizeHookFrase(obj.hookFrase, scenes[0]?.fala ?? ""),
    format,
    sceneCount,
    sceneDurationS: durationS,
    // Modelo real: Cena 1 pela tabela base, Cenas 2..N a REFERENCE_SCENE_COST cada.
    creditsEstimated:
      (CREDIT_COST[durationS] ?? CREDIT_COST[6]) +
      (sceneCount - 1) * REFERENCE_SCENE_COST,
    scenes,
    tools,
    // Registra o modo de loop usado (ortogonal ao formato). Default false.
    loop,
  };
}

// ============================================================
// API PÚBLICA
// ============================================================

export interface GenerateVideoScriptInput {
  /** Nicho da conta (ex.: "IA no dia a dia / IA descomplicada"). */
  niche: string;
  /** Orçamento de créditos para ESTE vídeo (do contador mensal — ver trigger). */
  budgetCredits: number;
  /** Handle do Instagram do dono (ex.: "inteligenciafelix"). */
  instagramHandle: string;
  /**
   * Formato editorial (MELHORIA 1). Opcional: quando ausente, usa o default
   * ("ferramentas"). A TASK escolhe por rotação determinística e passa aqui.
   */
  format?: ScriptFormat;
  /**
   * ROTEIRO EM LOOP (seamless loop) — ORTOGONAL ao formato. Quando true, o
   * roteiro é escrito pra emendar a última fala na primeira no replay automático.
   * Opcional: default false (comportamento atual). A UI passa o toggle aqui.
   */
  loop?: boolean;
  /**
   * M-70 — ANTI-REPETIÇÃO DE TÓPICO: temas dos roteiros recentes da conta, pra o
   * modelo NÃO repetir tema/ângulo/ferramentas. A TASK busca e passa. Opcional.
   */
  recentTopics?: string[];
}

/**
 * Gera um roteiro de vídeo credit-aware.
 *
 * 1. planScenes(budget) decide duração + nº de cenas.
 * 2. Chamada GROUNDED (Google Search) pesquisa tema atual + 3 ferramentas reais.
 * 3. Chamada de ESTRUTURAÇÃO (JSON mode) transforma a pesquisa no roteiro tipado.
 *
 * Degradação graciosa: se o grounding falhar, a pesquisa cai num placeholder
 * e a estruturação ainda roda (o modelo usa o próprio conhecimento).
 *
 * @throws Error se GEMINI_API_KEY ausente ou se a estruturação não retornar cenas.
 */
export async function generateVideoScript(
  input: GenerateVideoScriptInput
): Promise<VideoScript> {
  const niche = input.niche?.trim() || "IA no dia a dia";
  const handle = input.instagramHandle?.trim().replace(/^@/, "") || "perfil";
  const format = input.format ?? DEFAULT_SCRIPT_FORMAT;
  const loop = input.loop ?? false;
  const plan = planScenes(input.budgetCredits);

  const genAI = getGenAI();

  // ── Passo 1: PESQUISA grounded (material atual conforme o formato) ──
  let research = "";
  if (GROUNDING_ENABLED) {
    try {
      const groundedModel = genAI.getGenerativeModel({
        model: MODEL,
        // grounding não combina com responseMimeType JSON — pedimos markdown.
        // O SDK antigo só tipa googleSearchRetrieval (1.5); 2.x usa google_search.
        tools: [{ google_search: {} } as unknown as Tool],
        generationConfig: { temperature: 0.7 },
      });
      const result = await groundedModel.generateContent(
        buildResearchPrompt(niche, handle, format)
      );
      research = result.response.text().trim();
    } catch (err) {
      console.warn(
        `[script-writer] grounding falhou (${
          err instanceof Error ? err.message.slice(0, 120) : "erro"
        }) — estruturando sem pesquisa fresca`
      );
    }
  }
  if (!research) {
    research = RESEARCH_FALLBACK[format](niche);
  }

  // ── Passo 2: ESTRUTURAÇÃO em JSON (sem grounding) ──
  const model = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.9,
    },
  });
  const result = await model.generateContent(
    buildScriptPrompt(
      niche,
      handle,
      research,
      plan.sceneCount,
      plan.sceneDurationS,
      format,
      loop,
      input.recentTopics ?? []
    )
  );
  const parsed = extractJsonObject(result.response.text());

  const script = toVideoScript(
    parsed,
    plan.sceneDurationS,
    `Tendência de ${niche}`,
    format,
    loop
  );

  // M-70 — checagem determinística de CTA-desonesta/clichê de IA no roteiro
  // montado. O roteiro NÃO é auto-postado (o dono revisa em /roteiros e grava o
  // vídeo), mas isto pega "link na bio"/entrega por DM na FALA e clichês — loga
  // pra revisão (o prompt já proíbe; isto é o piso quando o modelo desobedece).
  const slopText = [
    script.hookFrase ?? "",
    ...script.scenes.map((s) => s.fala),
  ].join("\n");
  const slop = detectHardSlopInText(slopText);
  if (slop.length > 0) {
    console.warn(
      `[script-writer] roteiro com possível slop (${slop.join(", ")}) — revisar antes de gravar`
    );
  }

  return script;
}
