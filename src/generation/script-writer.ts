// src/generation/script-writer.ts
//
// ============================================================
// M-53 — ROTEIRISTA credit-aware (gerador de roteiros de vídeo)
//
// Porta o protótipo APROVADO (Desktop/reel-teste/roteirista_proto.py) para o
// motor. Sintetiza os MÉTODOS PÚBLICOS de Hormozi/Schwartz/Halbert/Ogilvy NA
// VOZ do dono da conta (ex.: @inteligenciafelix), SEM impersonar/citar esses
// copywriters no conteúdo. Pesquisa uma tendência real de IA (Gemini com
// GOOGLE SEARCH GROUNDING) e produz N cenas com a estrutura:
//   GANCHO → 3 IAs REAIS nomeadas (1 cena/IA) → PAYOFF → CTA (palavra-chave).
//
// O planejador (planScenes) dimensiona DURAÇÃO e nº de cenas pelos créditos
// disponíveis do Omni Flash (9:16), preferindo cenas LONGAS (mais conteúdo) e
// reduzindo só quando o orçamento aperta.
//
// PARSE ROBUSTO: o grounding do Gemini não combina com responseMimeType JSON
// (mesma restrição do market-intel). Por isso fazemos DUAS chamadas:
//   1) GROUNDED — pesquisa o tema atual + 3 ferramentas reais (texto/markdown).
//   2) ESTRUTURAÇÃO — segunda chamada (sem grounding, JSON mode) que transforma
//      a pesquisa no roteiro tipado VideoScript.
// Se a estruturação falhar, caímos no parser tolerante de markdown.
// ============================================================

import { GoogleGenerativeAI, type Tool } from "@google/generative-ai";

/** Modelo do roteirista (override por env). gemini-2.5-flash aceita grounding 2.x. */
const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/** Liga/desliga o grounding (mesma convenção do market-intel). */
const GROUNDING_ENABLED = !["0", "false", "off"].includes(
  (process.env.SCRIPT_WRITER_GROUNDING ?? "on").toLowerCase()
);

// ============================================================
// TABELA DE CRÉDITOS — Omni Flash 9:16 (confirmada nas telas do protótipo)
// Chave = duração da cena em segundos; valor = créditos por cena.
// ============================================================
export const CREDIT_COST: Record<number, number> = {
  4: 7,
  6: 10,
  8: 12,
  10: 15,
};

/** Palavras de FALA por cena (~2.7 palavras/seg) — guia o tamanho da narração. */
const WORDS_PER_DURATION: Record<number, number> = {
  4: 11,
  6: 16,
  8: 22,
  10: 27,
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

/** Papel de cada cena na estrutura do roteiro. */
export type SceneRole = "gancho" | "ferramenta" | "payoff" | "cta";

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
  /** Nº de cenas. */
  sceneCount: number;
  /** Duração de cada cena em segundos. */
  sceneDurationS: number;
  /** Créditos estimados deste roteiro (sceneCount × CREDIT_COST[sceneDurationS]). */
  creditsEstimated: number;
  /** Cenas (ordenadas: gancho → ferramentas → payoff → cta). */
  scenes: VideoScene[];
  /** 3 ferramentas de IA reais nomeadas + links oficiais. */
  tools: ScriptTool[];
}

/** Plano de cenas dimensionado pelo orçamento. */
export interface ScenePlan {
  sceneCount: number;
  sceneDurationS: number;
  creditsEstimated: number;
}

/**
 * Porta de plan() do protótipo: dado um orçamento de créditos, escolhe a
 * combinação de (duração, nº de cenas) que cabe — preferindo cenas LONGAS
 * (mais conteúdo) e reduzindo a duração só quando o orçamento aperta.
 *
 * Itera duração (10→4) e, para cada uma, nº de cenas (8→6); retorna a primeira
 * combinação cujo custo total cabe no orçamento. Fallback: 6 cenas × 4s
 * (o roteiro mais barato possível), igual ao protótipo.
 */
export function planScenes(budgetCredits: number): ScenePlan {
  for (const dur of DURATIONS) {
    for (const n of SCENE_COUNTS) {
      const cost = n * CREDIT_COST[dur];
      if (cost <= budgetCredits) {
        return { sceneCount: n, sceneDurationS: dur, creditsEstimated: cost };
      }
    }
  }
  // Orçamento apertado demais: roteiro mínimo (6 × 4s).
  return {
    sceneCount: 6,
    sceneDurationS: 4,
    creditsEstimated: 6 * CREDIT_COST[4],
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

/** Prompt da 1ª chamada (GROUNDED): pesquisa tema atual + 3 ferramentas reais. */
function buildResearchPrompt(niche: string, instagramHandle: string): string {
  return [
    `Você é pesquisador de tendências de ${niche} para conteúdo de Instagram do criador @${instagramHandle}.`,
    "USE A BUSCA (Google Search) para encontrar uma TENDÊNCIA ATUAL e real, útil pro dia a dia,",
    `dentro do nicho "${niche}".`,
    "Escolha 3 FERRAMENTAS REAIS e atuais (nomes verdadeiros, links oficiais) com diferenciais",
    "claros e verificáveis, ligadas a essa tendência.",
    "",
    "Responda em markdown simples:",
    "TENDÊNCIA: <uma frase descrevendo a tendência atual>",
    "FERRAMENTA 1: <nome> | <link oficial> | <diferencial em 1 frase>",
    "FERRAMENTA 2: <nome> | <link oficial> | <diferencial em 1 frase>",
    "FERRAMENTA 3: <nome> | <link oficial> | <diferencial em 1 frase>",
  ].join("\n");
}

/**
 * Prompt da 2ª chamada (ESTRUTURAÇÃO em JSON): transforma a pesquisa no roteiro
 * tipado. Porta o PROMPT do protótipo — estrutura Hormozi, identidade visual
 * TRAVADA, prompt pronto pro Flow por cena.
 */
function buildScriptPrompt(
  niche: string,
  instagramHandle: string,
  research: string,
  sceneCount: number,
  durationS: number
): string {
  const wordTarget = WORDS_PER_DURATION[durationS] ?? 16;
  return `Você é um ROTEIRISTA-MESTRE de conteúdo orgânico para Instagram Reels.
${ANTI_IMPERSONATION}
Você escreve NA VOZ do criador @${instagramHandle} (nicho: "${niche}", PT-BR, didático, direto, sem termos técnicos).

PESQUISA (use como base — tema atual e 3 ferramentas reais já levantadas):
"""
${research}
"""

Escreva um roteiro de vídeo com EXATAMENTE ${sceneCount} CENAS de ${durationS}s cada (~${wordTarget} palavras de FALA por cena).
Estrutura obrigatória (método de gancho + valor em série + CTA de engajamento honesto — SEM isca/"ímã de captura"; a conta NÃO entrega material por DM):
- Cena 1 = GANCHO forte + promessa ("anota essas 3").
- Cenas do meio = NOMEAR e explicar o diferencial de cada uma das 3 ferramentas (1 cena por ferramenta).
- Penúltima = PAYOFF (recapitula o valor: o que a pessoa ganha).
- Última = CTA de ENGAJAMENTO PURO: peça pra comentar qual das 3 a pessoa vai testar primeiro, salvar e seguir. NUNCA prometa enviar os links/material por DM ou comentário — a conta NÃO entrega automático, isso seria promessa FALSA. As 3 ferramentas JÁ foram nomeadas no vídeo (esse é o valor; quem quiser é só buscar pelo nome).
Entrega valor ANTES do CTA (conteúdo educativo que segura até o fim).
COPY CONCRETA, não genérica: use resultados específicos e número/tempo quando der (ex.: "escreve um e-mail em 10 segundos", "cria uma arte sem saber design"). EVITE clichês de hype ("incrível", "game changer", "mudar seu jogo", "magia", "vai explodir", "cérebro extra") — credibilidade vale mais que empolgação.

IDENTIDADE VISUAL TRAVADA (idêntica em todas as cenas, pro Flow gerar a mesma pessoa/cena):
homem, barba curta, CAMISETA PRETA LISA, home office moderno (estante desfocada, plantas, luz quente ao fundo),
MICROFONE DE LAPELA na gola, vertical 9:16. Só a fala e o leve movimento de câmera mudam entre as cenas.

Responda APENAS JSON válido (sem markdown, sem texto fora do JSON) neste formato EXATO:
{
  "topic": "<tema/tendência em uma frase>",
  "scenes": [
    {
      "role": "gancho | ferramenta | payoff | cta",
      "fala": "<fala em PT-BR, ~${wordTarget} palavras>",
      "cenario": "<descrição do ambiente>",
      "camera": "<enquadramento + movimento>",
      "roupa": "camiseta preta lisa",
      "iluminacao": "<descrição da luz>",
      "mic": "lapela",
      "broll": "<o que o motor mostra de b-roll>",
      "flowPrompt": "<prompt único EM INGLÊS com pessoa+cenário+câmera+roupa+luz+mic e a FALA em português entre aspas>"
    }
  ],
  "tools": [
    { "name": "<nome da ferramenta 1>", "url": "<link oficial>" },
    { "name": "<nome da ferramenta 2>", "url": "<link oficial>" },
    { "name": "<nome da ferramenta 3>", "url": "<link oficial>" }
  ]
}
O array "scenes" deve ter EXATAMENTE ${sceneCount} itens, com role na ordem: gancho, ferramenta, ferramenta, ferramenta, payoff, cta (ajustando o nº de ferramentas pra fechar ${sceneCount} cenas).`;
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

/** Normaliza um role textual no enum SceneRole (default 'ferramenta'). */
function normalizeRole(value: unknown): SceneRole {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (v === "gancho" || v === "hook") return "gancho";
  if (v === "payoff") return "payoff";
  if (v === "cta") return "cta";
  return "ferramenta";
}

/** String segura (trim) com fallback. */
function str(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/**
 * Converte o objeto cru da IA em VideoScript validado e completo. Preenche
 * campos faltantes com defaults da identidade visual TRAVADA (nunca lança por
 * campo ausente — só por estrutura totalmente quebrada).
 */
function toVideoScript(
  parsed: unknown,
  durationS: number,
  topicFallback: string
): VideoScript {
  const obj = (parsed ?? {}) as Record<string, unknown>;
  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  if (rawScenes.length === 0) {
    throw new Error("roteiro: nenhuma cena na resposta da IA");
  }

  const scenes: VideoScene[] = rawScenes.map((s) => {
    const rec = (s ?? {}) as Record<string, unknown>;
    return {
      role: normalizeRole(rec.role),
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
      broll: str(rec.broll),
      flowPrompt: str(rec.flowPrompt),
    };
  });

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
    sceneCount,
    sceneDurationS: durationS,
    creditsEstimated: sceneCount * (CREDIT_COST[durationS] ?? CREDIT_COST[6]),
    scenes,
    tools,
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
  const plan = planScenes(input.budgetCredits);

  const genAI = getGenAI();

  // ── Passo 1: PESQUISA grounded (tema + 3 ferramentas reais) ──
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
        buildResearchPrompt(niche, handle)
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
    research = `TENDÊNCIA: ferramentas de ${niche} úteis no dia a dia. Escolha 3 ferramentas REAIS, atuais e gratuitas/freemium, com links oficiais.`;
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
    buildScriptPrompt(niche, handle, research, plan.sceneCount, plan.sceneDurationS)
  );
  const parsed = extractJsonObject(result.response.text());

  return toVideoScript(parsed, plan.sceneDurationS, `Tendência de ${niche}`);
}
