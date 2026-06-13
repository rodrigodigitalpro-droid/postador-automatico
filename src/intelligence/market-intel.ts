/**
 * market-intel — Inteligência de mercado diária (Fase 2 "Estrategista Digital").
 *
 * Produz um "pulso de mercado" por NICHO: uma lista curta de ângulos/ganchos
 * OPORTUNOS (timely) que tornam o conteúdo do dia mais relevante e atual.
 * O brief é cacheado por (nicho, dia) na tabela `market_intel` — uma única
 * chamada de IA serve todas as contas do mesmo nicho no mesmo dia.
 *
 * Degradação graciosa: qualquer falha (sem GEMINI_API_KEY, erro de rede, JSON
 * inválido, erro de banco) resulta em `null` — a geração de conteúdo segue
 * normalmente, apenas sem o bloco de pulso de mercado.
 *
 * NOTA DE HONESTIDADE: sem uma News API contratada, os ângulos vêm do
 * conhecimento do modelo condicionado pela DATA (sazonalidade, datas
 * comemorativas, ciclos recorrentes do nicho), não de manchetes ao vivo.
 * A função `parseMarketBrief` é PURA e testável; a parte de IA/banco é isolada.
 */
import { GoogleGenerativeAI, type Tool } from "@google/generative-ai";
import { z } from "zod";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { marketIntel } from "../db/schema.js";
import { MUSIC_MOODS } from "../media/music-library.js";

// NOTA: o client do banco (../db/client.js) lança se DATABASE_URL estiver
// ausente JÁ NA IMPORTAÇÃO. Para manter as funções PURAS deste módulo
// testáveis sem banco, ele é importado DINAMICAMENTE só nas funções que tocam
// o banco (getOrCreateDailyBrief / readCachedBrief).

// M-08: o pulso de mercado é tarefa leve (ângulos do dia, 1x/dia/nicho) —
// modelo mais barato por padrão; override via MARKET_INTEL_MODEL.
const MODEL = process.env.MARKET_INTEL_MODEL ?? "gemini-2.5-flash-lite";

/** Liga/desliga o pulso de mercado (1 chamada de IA por nicho/dia). */
export const MARKET_INTEL_ENABLED = !["0", "false", "off"].includes(
  (process.env.MARKET_INTEL ?? "on").toLowerCase()
);

export const MarketAngleSchema = z.object({
  /** Gancho pronto para abrir um post (curto, específico). */
  hook: z.string().min(1),
  /** Por que é oportuno agora (ângulo/contexto). */
  angle: z.string().min(1),
  /** Tipo: 'sazonal' | 'tendência' | 'debate' | 'recorrente' | 'evento' etc. */
  type: z.string().min(1),
});

/**
 * Tendência de trilha sonora do dia (M-41). `mood` é texto livre da IA —
 * a normalização para um mood da biblioteca acontece no consumo
 * (music-library.normalizeMood), mantendo o parse tolerante.
 */
export const MusicTrendSchema = z.object({
  /** Mood em alta (idealmente um da lista MUSIC_MOODS). */
  mood: z.string().min(1),
  /** Descrição curta do estilo em alta (contexto, opcional). */
  style: z.string().optional(),
});

export const MarketBriefSchema = z.object({
  niche: z.string().min(1),
  date: z.string().min(1),
  angles: z.array(MarketAngleSchema).min(1).max(6),
  note: z.string().optional(),
  music: MusicTrendSchema.optional(),
});

export type MarketAngle = z.infer<typeof MarketAngleSchema>;
export type MusicTrend = z.infer<typeof MusicTrendSchema>;
export type MarketBrief = z.infer<typeof MarketBriefSchema>;

/** Data UTC no formato YYYY-MM-DD (chave de cache do brief). */
export function todayUTC(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Monta o prompt do pulso de mercado. PURA e testável.
 * `positioning` (opcional) deixa os ângulos coerentes com a marca.
 * `grounded` (M-34): quando o modelo tem Google Search, o prompt muda de
 * "sazonalidade segura" para CAÇADOR DE TENDÊNCIAS REAIS — lançamentos,
 * notícias e debates dos últimos dias, com nomes verdadeiros. Essencial em
 * nichos rápidos (IA, tecnologia, marketing).
 */
export function buildMarketIntelPrompt(
  niche: string,
  dateISO: string,
  positioning?: string,
  grounded = false
): string {
  const brandLine = positioning
    ? `\nThe brand positioning is: "${positioning}". Keep angles coherent with it.`
    : "";

  const sourcing = grounded
    ? `Use Google Search to find what ACTUALLY happened in the "${niche}" world in the LAST 7 DAYS: real product launches, real announcements, real research/news, and the debates people are actually having right now. Name the real products/companies/events. Prefer the 2-3 hottest, most-discussed topics. If genuinely nothing notable happened, fall back to seasonality and recurring debates — NEVER invent news.`
    : `Base your angles on what is genuinely time-sensitive for this date: seasonality, recurring calendar moments (holidays, season changes, back-to-school, new-year cycles, monthly/quarterly habits), and well-known recurring debates or shifts in the "${niche}" world. Do NOT invent fake breaking news, fake statistics, or fake product launches.`;

  const musicSourcing = grounded
    ? `Also use Google Search to identify the SOUNDTRACK style currently trending on Instagram Reels and TikTok for the "${niche}" niche (genre, energy, mood — e.g. what kind of audio the viral posts of this niche are using this week).`
    : `Also pick the SOUNDTRACK mood that best fits the "${niche}" niche for this date (vibe + seasonality).`;

  return `You are a sharp social-media trend strategist for the "${niche}" niche.
Today's date is ${dateISO}. Produce 4 TIMELY content angles a creator could post about RIGHT NOW to feel current and relevant.${brandLine}

${sourcing}

Each angle must be SPECIFIC to "${niche}" — never generic. Avoid AI cliché openers.

${musicSourcing} NEVER name copyrighted songs or artists — translate the trend into ONE mood from this exact list: ${MUSIC_MOODS.join("|")}.

Respond with ONLY valid JSON (no markdown, no commentary) in this exact shape:
{"angles":[{"hook":"<a scroll-stopping opening line>","angle":"<why it's timely right now, 1 sentence>","type":"<sazonal|tendência|debate|recorrente|evento|lançamento>"}],"music":{"mood":"<one mood from the list>","style":"<3-6 words describing the trending sound>"}}
Return between 3 and 5 angles. JSON only.`;
}

/**
 * Parse + validação LENIENTE da resposta da IA para um MarketBrief.
 * PURA e testável. Preenche `niche`/`date` (a IA só devolve `angles`).
 * Retorna null em qualquer falha de parse/validação.
 */
export function parseMarketBrief(
  raw: string | null | undefined,
  niche: string,
  dateISO: string
): MarketBrief | null {
  if (!raw) return null;

  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;

  // Música é OPCIONAL e tolerante: inválida → descartada sem invalidar o brief.
  const musicValidation = MusicTrendSchema.safeParse(obj.music);

  const candidate = {
    niche,
    date: dateISO,
    angles: obj.angles,
    note: typeof obj.note === "string" ? obj.note : undefined,
    music: musicValidation.success ? musicValidation.data : undefined,
  };

  const validation = MarketBriefSchema.safeParse(candidate);
  return validation.success ? validation.data : null;
}

/**
 * Formata o brief como um bloco <market_pulse> para o prompt de geração.
 * PURA. Instrui o modelo a usar NO MÁXIMO um ângulo e nunca forçar.
 */
export function formatMarketBriefForPrompt(brief: MarketBrief): string {
  const lines = brief.angles
    .map((a) => `- [${a.type}] ${a.hook} — ${a.angle}`)
    .join("\n");
  const note = brief.note ? `\n${brief.note}` : "";

  return `<market_pulse>
Today is ${brief.date}. These are current, timely angles for the "${brief.niche}" niche.
Weave in AT MOST ONE of them if it genuinely strengthens today's post — never force it, and never sacrifice the core idea or the brand strategy just to sound topical.
${lines}${note}
</market_pulse>`;
}

/**
 * Chama o Gemini e devolve um MarketBrief validado. LANÇA em falha (sem chave,
 * erro de rede, JSON inválido). Use `getOrCreateDailyBrief` para o caminho seguro.
 */
export async function synthesizeMarketBrief(
  niche: string,
  dateISO: string,
  positioning?: string
): Promise<MarketBrief> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY env var is not set");
  }

  const genAI = new GoogleGenerativeAI(apiKey);

  // ── M-34: BUSCADOR DE TENDÊNCIAS EM TEMPO REAL ──
  // Caminho preferido: Gemini com GOOGLE SEARCH GROUNDING — os ângulos vêm
  // de lançamentos/notícias REAIS dos últimos dias, não da memória do
  // modelo (essencial em nichos rápidos como IA). Restrições da API:
  //   - grounding não combina com responseMimeType JSON → pedimos JSON no
  //     prompt e usamos o parser tolerante (parseMarketBrief já limpa fences)
  //   - o SDK antigo tipa só googleSearchRetrieval (1.5); modelos 2.x usam
  //     a chave `google_search` — passamos via cast (serializa como JSON puro)
  // Falhou por qualquer motivo → fallback para o caminho sem grounding.
  const groundingEnabled = !["0", "false", "off"].includes(
    (process.env.MARKET_INTEL_GROUNDING ?? "on").toLowerCase()
  );

  if (groundingEnabled) {
    try {
      const groundedModel = genAI.getGenerativeModel({
        model: MODEL,
        tools: [{ google_search: {} } as unknown as Tool],
        generationConfig: { temperature: 0.7 },
      });
      const result = await groundedModel.generateContent(
        buildMarketIntelPrompt(niche, dateISO, positioning, true)
      );
      const brief = parseMarketBrief(result.response.text(), niche, dateISO);
      if (brief) return brief;
      console.warn(
        "[market-intel] resposta grounded inválida — tentando sem grounding"
      );
    } catch (err) {
      console.warn(
        `[market-intel] grounding falhou (${err instanceof Error ? err.message.slice(0, 120) : "erro"}) — tentando sem grounding`
      );
    }
  }

  const model = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.8,
    },
  });

  const result = await model.generateContent(
    buildMarketIntelPrompt(niche, dateISO, positioning)
  );
  const brief = parseMarketBrief(result.response.text(), niche, dateISO);
  if (!brief) {
    throw new Error("market-intel: resposta da IA inválida");
  }
  return brief;
}

/**
 * Retorna o brief do dia para o nicho, criando-o (e cacheando) se necessário.
 * NUNCA lança: qualquer erro resulta em `null` (fallback gracioso).
 *
 * Concorrência: várias contas do mesmo nicho podem disparar em paralelo. O
 * INSERT usa onConflictDoNothing no índice único (niche, briefDate); em corrida,
 * relê o registro vencedor.
 */
export async function getOrCreateDailyBrief(
  niche: string,
  dateISO: string = todayUTC(),
  positioning?: string
): Promise<MarketBrief | null> {
  if (!MARKET_INTEL_ENABLED) return null;
  const normalizedNiche = niche.trim();
  if (!normalizedNiche) return null;

  try {
    // 1) Cache hit?
    const cached = await readCachedBrief(normalizedNiche, dateISO);
    if (cached) return cached;

    // 2) Sintetiza e persiste.
    const brief = await synthesizeMarketBrief(
      normalizedNiche,
      dateISO,
      positioning
    );

    const { db } = await import("../db/client.js");
    await db
      .insert(marketIntel)
      .values({
        id: randomUUID(),
        niche: normalizedNiche,
        briefDate: dateISO,
        brief: JSON.stringify(brief),
      })
      .onConflictDoNothing({
        target: [marketIntel.niche, marketIntel.briefDate],
      });

    return brief;
  } catch {
    // Em corrida (outra conta inseriu primeiro) ou falha transitória, tenta
    // reler o cache uma última vez antes de desistir.
    try {
      return await readCachedBrief(normalizedNiche, dateISO);
    } catch {
      return null;
    }
  }
}

/**
 * Mood de trilha em alta HOJE para o nicho (M-41) — leitura SOMENTE de cache.
 * Nunca sintetiza (a produção de mídia roda depois da geração de conteúdo,
 * que já criou o brief do dia; sem cache → null → mood padrão do nicho).
 * Zero custo extra de IA. Nunca lança.
 */
export async function getCachedMusicTrend(
  niche: string,
  dateISO: string = todayUTC()
): Promise<string | null> {
  if (!MARKET_INTEL_ENABLED) return null;
  const normalized = niche.trim();
  if (!normalized) return null;
  try {
    const brief = await readCachedBrief(normalized, dateISO);
    return brief?.music?.mood ?? null;
  } catch {
    return null;
  }
}

/** Lê e parseia o brief cacheado (ou null). */
async function readCachedBrief(
  niche: string,
  dateISO: string
): Promise<MarketBrief | null> {
  const { db } = await import("../db/client.js");
  const rows = await db
    .select({ brief: marketIntel.brief })
    .from(marketIntel)
    .where(and(eq(marketIntel.niche, niche), eq(marketIntel.briefDate, dateISO)))
    .limit(1);

  return parseMarketBrief(rows[0]?.brief ?? null, niche, dateISO);
}
