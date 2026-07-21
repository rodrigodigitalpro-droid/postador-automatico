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
import { and, eq, lt, desc } from "drizzle-orm";
import { marketIntel } from "../db/schema.js";
import { MUSIC_MOODS } from "../media/music-library.js";
// M-168 — manchetes de IA confirmadas do Hacker News (grátis, sem chave):
// fatos verificáveis com URL real entram no prompt do brief, inclusive no
// caminho sem grounding (onde eram proibidos por serem alucináveis).
import {
  fetchHackerNewsAIHeadlines,
  type HNHeadline,
} from "./hackernews.js";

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
  /**
   * M-110 #prova-documental — URL da FONTE REAL da notícia deste ângulo, quando o
   * brief veio do Google Search grounding (fatos reais dos últimos dias). É a
   * ÚNICA fonte de verdade das URLs no motor: a prova documental do carrossel só
   * pode citar uma URL que CONSTE aqui (cross-check em generate-content). Opcional
   * — o caminho sem grounding (memória do modelo) não tem fonte verificável, então
   * omite; briefs antigos sem `url` seguem válidos.
   */
  url: z.string().optional(),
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
 * AUD-F9 — TTL do brief diário. O trendjacking é uma REGRA DE PRODUTO: os
 * assuntos precisam ser ATUAIS. O cache era só por (nicho, DIA), então um brief
 * gerado à 00h30 servia posts das 20h com a "pauta de ontem de manhã". Reduzimos
 * a janela útil pra 6 HORAS: brief mais velho que isso é tratado como cache MISS
 * e regenerado (pega notícia fresca). Override por env (minutos) p/ ajuste sem
 * redeploy; default 360min = 6h.
 */
export const BRIEF_TTL_MS = (() => {
  const min = Number(process.env.MARKET_INTEL_TTL_MIN);
  return Number.isFinite(min) && min > 0 ? min * 60_000 : 6 * 60 * 60_000;
})();

/**
 * Monta o prompt do pulso de mercado. PURA e testável.
 * `positioning` (opcional) deixa os ângulos coerentes com a marca.
 * `grounded` (M-34): quando o modelo tem Google Search, o prompt muda de
 * "sazonalidade segura" para CAÇADOR DE TENDÊNCIAS REAIS — lançamentos,
 * notícias e debates dos últimos dias, com nomes verdadeiros. Essencial em
 * nichos rápidos (IA, tecnologia, marketing).
 * `confirmedHeadlines` (M-168): manchetes REAIS da front page do Hacker News
 * — fatos pré-verificados por votos que o modelo pode usar como ângulo com a
 * URL verdadeira, mesmo sem grounding (a URL é validada depois de forma
 * determinística contra esta lista — stripUnverifiedUrls).
 */
export function buildMarketIntelPrompt(
  niche: string,
  dateISO: string,
  positioning?: string,
  grounded = false,
  confirmedHeadlines: readonly HNHeadline[] = []
): string {
  const brandLine = positioning
    ? `\nThe brand positioning is: "${positioning}". Keep angles coherent with it.`
    : "";

  const confirmedBlock =
    confirmedHeadlines.length > 0
      ? `\n\nCONFIRMED REAL tech headlines RIGHT NOW (Hacker News front page today, community-upvoted — VERIFIED facts, each with its REAL url):\n${confirmedHeadlines
          .map(
            (h, i) =>
              `${i + 1}. "${h.title}" (${h.score} points) — ${h.url ?? h.hnUrl}`
          )
          .join(
            "\n"
          )}\nWhen one of these fits "${niche}", PREFER it as an angle source (guaranteed fresh and real). For an angle built from one of them, set "url" EXACTLY to that headline's url.`
      : "";

  const sourcing = grounded
    ? `Use Google Search to find the BIGGEST, most VIRAL, most-DISCUSSED things happening RIGHT NOW (last 1-3 days), from TWO sources:
(1) NICHE NEWS — the hottest real stories in the "${niche}" world: product launches, bans/restrictions, lawsuits, leadership drama, shocking benchmarks/results, policy fights, heated public debates. ALWAYS name the real product/company/person and what actually changed.
(2) BROAD TRENDJACKING — the biggest trending moments a HUGE audience is talking about today even if NOT about "${niche}": major sports results/matches, viral moments, record-breaking or milestone events, pop-culture buzz, widely-shared debates. For EACH broad trend you MUST include the BRIDGE inside the "angle": a smart, non-forced connection to "${niche}" (e.g. a dramatic sports COMEBACK → a lesson about iterating/persisting with AI). The trend is the HOOK that stops the scroll; the "${niche}" insight is the PAYOFF.
RANK everything by how much buzz/virality it is generating RIGHT NOW and pick the 3-4 with the HIGHEST viral potential.
BRAND SAFETY (critical): ride ONLY positive, exciting, fun, or healthy-debate hype — sports wins, launches, milestones, viral wins, memes, tech debates. NEVER exploit tragedies, deaths, accidents, disasters, war/violence victims, crime, illness, grief, or divisive partisan politics/religion to chase engagement: bridging human suffering to a niche for clout is tone-deaf and damages the brand. If the biggest trend is sensitive, SKIP it and pick the next SAFE one.
ALWAYS use REAL, current facts — NEVER invent a result, score, statistic, launch or event. Do NOT use vague seasonal/calendar framings ("summer", "AI summer", "mid-year", "back-to-school", "playlist", "new-year") — FORBIDDEN.`
    : `WITHOUT live search, anchor the angles on (1) well-known REAL, still-relevant "${niche}" events/launches/HEATED controversies you are confident about (name the real product/company/person — frontier models, agent tools, regulation fights, big public debates), AND (2) big, widely-known cultural/sports/tech MOMENTS of this exact period that you can BRIDGE to "${niche}" with a smart, non-forced angle (the trend is the HOOK, the "${niche}" insight is the PAYOFF — put the bridge inside the "angle"). BRAND SAFETY: ride ONLY positive/exciting/healthy-debate hype — NEVER tragedies, deaths, disasters, violence, crime, grief, or divisive partisan politics/religion. Do NOT invent fake breaking news, fake scores/statistics or fake launches, and do NOT fall back to vague seasonal/calendar framings ("summer", "mid-year", "back-to-school", "playlist") — FORBIDDEN.`;

  const musicSourcing = grounded
    ? `Also use Google Search to identify the SOUNDTRACK style currently trending on Instagram Reels and TikTok for the "${niche}" niche (genre, energy, mood — e.g. what kind of audio the viral posts of this niche are using this week).`
    : `Also pick the SOUNDTRACK mood that best fits the "${niche}" niche for this date (vibe + seasonality).`;

  return `You are a sharp social-media trend strategist for the "${niche}" niche.
Today's date is ${dateISO}. Produce 4 TIMELY content angles a creator could post about RIGHT NOW to RIDE THE HYPE and maximize engagement/virality.${brandLine}

${sourcing}${confirmedBlock}

Each angle must be SPECIFIC and concrete (a NAMED event/topic) and tie back to "${niche}" — directly for niche news, or via the BRIDGE for a broad trend. Never generic. Avoid AI cliché openers.

${musicSourcing} NEVER name copyrighted songs or artists — translate the trend into ONE mood from this exact list: ${MUSIC_MOODS.join("|")}.

${
    grounded
      ? `For EACH angle that comes from a REAL news story you found via search, ALSO return its "url" = the FULL, REAL source URL you actually used (the publisher's article link, e.g. "https://www.reuters.com/technology/..."). Copy it EXACTLY as found — NEVER invent, shorten, or guess a URL. If an angle has no single real source URL (a broad seasonal framing, a general debate), OMIT the "url" field for that angle. Do NOT fabricate a link just to fill the field.`
      : confirmedHeadlines.length > 0
        ? `Only include a "url" field for an angle built from one of the CONFIRMED headlines above, copied EXACTLY from that list. For ANY other angle, OMIT the "url" field — without live search a guessed URL would be fabricated.`
        : `Do NOT include any "url" field — without live search you have no real source link, and a guessed URL would be fabricated.`
  }

Respond with ONLY valid JSON (no markdown, no commentary) in this exact shape:
{"angles":[{"hook":"<a scroll-stopping opening line>","angle":"<why it's timely right now, 1 sentence>","type":"<sazonal|tendência|debate|recorrente|evento|lançamento>"${
    grounded || confirmedHeadlines.length > 0
      ? `,"url":"<the REAL source URL for this angle, copied exactly; OMIT if none>"`
      : ""
  }}],"music":{"mood":"<one mood from the list>","style":"<3-6 words describing the trending sound>"}}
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
 * M-109 #controle-de-marca — sinais de TREND AMPLO (esporte/pop-cultura/viral/
 * marco), que o prompt do brief manda "pontear" pro nicho. Quando o cliente
 * DESLIGA o trendjacking, filtramos esses ângulos: sobra só a novidade DIRETA do
 * nicho (mais atemporal/evergreen p/ marcas que pedem). PT+EN, palavra inteira.
 * Heurística deliberadamente conservadora (só pega marcador claro de trend amplo).
 */
const BROAD_TREND_RE =
  /\b(sports?|match(es)?|game|goal|championship|cup|final|olympics?|world cup|viral|meme|trending|celebrit(y|ies)|movie|film|series|show|album|concert|award|record[- ]?breaking|milestone|esporte|jogo|partida|gol|campeonato|copa|olimp[ií]adas?|viraliz\w*|celebridade|filme|s[ée]rie|novela|[aá]lbum|show|pr[eê]mio|recorde)\b/i;

/**
 * M-109 — o ângulo é um TREND AMPLO (fora do nicho, pontável) e não novidade
 * direta do nicho? Olha hook+angle+type. PURA e testável.
 */
export function looksBroadTrend(angle: MarketAngle): boolean {
  return BROAD_TREND_RE.test(`${angle.hook} ${angle.angle} ${angle.type}`);
}

// ── M-110 #prova-documental — CROSS-CHECK da fonte contra o brief real ──────────
// A prova documental do carrossel só pode citar uma FONTE que conste do brief que
// gerou o post (que veio do Google Search grounding — URLs reais). O `sourceProof`
// da IA é validado aqui ANTES de virar slide; reprovou → o motor descarta o campo
// e o post segue SEM o slide (nunca bloqueia). Funções PURAS e testáveis.

/**
 * Extrai o DOMÍNIO base de uma URL/domínio (minúsculo, sem "www.", sem porta/path).
 * Tolerante: aceita "https://www.reuters.com/tech/x" ou "Reuters.com" → "reuters.com".
 * Retorna "" quando não dá pra extrair um host plausível. PURA.
 */
export function extractDomain(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = String(raw).trim().toLowerCase();
  if (!s) return "";
  // remove esquema e credenciais
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  // primeiro segmento antes de "/", "?" ou "#" = host
  s = s.split(/[/?#]/, 1)[0] || "";
  s = s.replace(/^www\./, "");
  s = s.split(":", 1)[0]; // tira porta
  // host precisa ter ao menos um ponto e nenhum espaço (senão não é domínio)
  if (!s.includes(".") || /\s/.test(s)) return "";
  return s;
}

/** Normaliza um texto para comparação aproximada: minúsculo, sem acento, só
 * palavras (>=4 letras) — bom p/ casar manchetes que a IA pode reordenar/recortar. */
function significantWords(text: string): Set<string> {
  const norm = (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ");
  return new Set(norm.split(/\s+/).filter((w) => w.length >= 4));
}

/**
 * M-110 — o `sourceProof` da IA aponta para uma fonte que REALMENTE consta do
 * brief usado na geração? Critério (qualquer um aprova):
 *   1) MATCH POR URL EXATA — a url do proof bate (após normalizar domínio) com a
 *      url de algum ângulo do brief; OU
 *   2) DOMÍNIO + MANCHETE — o domínio do proof bate com o de algum ângulo E a
 *      manchete do proof compartilha >= 3 palavras significativas com o hook/angle
 *      DAQUELE ângulo (defesa contra "domínio certo, manchete inventada").
 * Sem nenhum ângulo com URL no brief → SEMPRE false (nada verificável → descarta).
 * PURA e testável.
 */
export function sourceProofMatchesBrief(
  proof: { publisher: string; headline: string; url: string } | null | undefined,
  brief: MarketBrief | null | undefined
): boolean {
  if (!proof || !brief) return false;
  const proofDomain = extractDomain(proof.url);
  if (!proofDomain) return false;

  const withUrl = brief.angles.filter((a) => extractDomain(a.url) !== "");
  if (withUrl.length === 0) return false; // brief sem fonte verificável

  const proofHeadWords = significantWords(proof.headline);
  for (const a of withUrl) {
    const angleDomain = extractDomain(a.url);
    if (angleDomain !== proofDomain) continue;
    // (1) domínio bate — se a URL inteira coincide, aprova direto.
    if ((a.url || "").trim().toLowerCase() === proof.url.trim().toLowerCase()) {
      return true;
    }
    // (2) domínio bate + manchete aproximada (>=2 palavras significativas comuns
    //     com o hook/angle do ângulo daquele domínio).
    const angleWords = significantWords(`${a.hook} ${a.angle}`);
    let common = 0;
    for (const w of proofHeadWords) if (angleWords.has(w)) common++;
    // 3 palavras (não 2): no nicho de IA o vocabulário é repetitivo
    // ("modelo", "lança", "inteligência") — 2 palavras casava manchete de UMA
    // notícia com a URL de OUTRA do mesmo veículo (review M-110). Se a manchete
    // é curta demais pra ter 3 significativas, só a URL EXATA aprova.
    if (proofHeadWords.size >= 3 && common >= 3) return true;
  }
  return false;
}

/**
 * Formata o brief como um bloco <market_pulse> para o prompt de geração. PURA.
 * M-77 — `newsMode`: quando LIGADO (nicho rápido tipo IA, decidido por NEWS_RATE),
 * a notícia/lançamento do dia é o ESQUELETO do post (não tempero) — espelha o
 * que o texto do Threads já faz. Desligado (default) = comportamento anterior
 * (tempero opcional, "use no máximo um, nunca force").
 *
 * M-109 #controle-de-marca — `opts.allowBroadTrends` (default true): quando o
 * cliente DESLIGA o trendjacking, filtramos os ângulos de trend amplo (esporte/
 * pop-cultura) e deixamos só a novidade DIRETA do nicho. O brief é cacheado por
 * nicho, então o filtro é AQUI (no format), não na síntese. Se o filtro zeraria
 * o brief (todos os ângulos eram amplos), mantemos os originais — melhor um bloco
 * on-niche do que nenhum contexto (o driver "no máximo um, nunca force" já segura).
 */
export function formatMarketBriefForPrompt(
  brief: MarketBrief,
  newsMode = false,
  opts: { allowBroadTrends?: boolean } = {}
): string {
  const allowBroadTrends = opts.allowBroadTrends !== false;
  let angles = brief.angles;
  if (!allowBroadTrends) {
    const nicheOnly = angles.filter((a) => !looksBroadTrend(a));
    if (nicheOnly.length > 0) angles = nicheOnly; // nunca esvazia o bloco
  }

  const lines = angles
    .map((a) => {
      // M-110 — mostra a FONTE real do ângulo (quando o brief a trouxer, via
      // grounding) para a IA poder COPIAR fielmente no sourceProof da prova
      // documental. Sem url no ângulo → nada é anexado (nada a copiar).
      const src = a.url && extractDomain(a.url) ? ` [source: ${a.url}]` : "";
      return `- [${a.type}] ${a.hook} — ${a.angle}${src}`;
    })
    .join("\n");
  const note = brief.note ? `\n${brief.note}` : "";

  const driver = newsMode
    ? `BUILD today's post AROUND the single HOTTEST angle below to ride its hype. It can be a REAL, NAMED niche launch/announcement/debate, OR a big BROAD trending moment (sports/viral/pop-culture) BRIDGED to the niche — use the trend as the scroll-stopping HOOK and the niche insight as the PAYOFF (exactly like turning a dramatic sports comeback into a lesson about using AI). Either way it is the TOPIC of the post, built on REAL current facts (name the real event/product/people + what actually happened + WHY it matters now) — NEVER invented, NEVER a score/stat you are unsure of. This is the SUBJECT of the post, not a decoration.`
    : `Weave in AT MOST ONE of them if it genuinely strengthens today's post — never force it, and never sacrifice the core idea or the brand strategy just to sound topical.`;

  return `<market_pulse>
Today is ${brief.date}. These are current, timely angles for the "${brief.niche}" niche.
${driver}
${lines}${note}
</market_pulse>`;
}

/**
 * Tipos de ângulo "quentes" (notícia/lançamento/debate) que justificam um post
 * news-driven. `type` é texto livre da IA, então comparamos sem acento.
 */
const HOT_ANGLE_TYPES = [
  "lancamento",
  "evento",
  "tendencia",
  "debate",
  "noticia",
];

/**
 * Normaliza um tipo livre da IA: minúsculo, sem acento, pontuação/dígitos viram
 * espaço (o `type` é texto livre — pode vir "Lançamento!" ou "notícia urgente").
 * Devolve palavras separadas por espaço único.
 */
function normalizeAngleType(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * M-77 — o brief do dia tem ALGUM ângulo QUENTE (lançamento/evento/tendência/
 * debate/notícia real)? Só evergreen (sazonal/recorrente) → false (não força
 * news mode num dia sem novidade). PURA e testável.
 *
 * Match por PALAVRA via startsWith (cobre plural e tipos com pontuação/palavra
 * extra: "Lançamento!", "notícia urgente", "tendências de mercado") — sem casar
 * dentro de palavra não-relacionada (ex.: "eventualmente" ≠ "evento").
 */
export function hasHotNewsAngle(brief: MarketBrief): boolean {
  return brief.angles.some((a) => {
    const words = normalizeAngleType(a.type).split(" ");
    return words.some((w) => HOT_ANGLE_TYPES.some((h) => w.startsWith(h)));
  });
}

/**
 * M-90 — molduras SAZONAIS/vagas que o fundador rejeita ("Verão da IA", mid-year,
 * back-to-school, playlist de verão...). O `hasHotNewsAngle` é leniente (um ângulo
 * "debate" vago conta como quente), então mesmo um brief sazonal passava — daí o
 * "Verão da IA" no ar. Este detector olha o TEXTO (hook+angle): se METADE+ dos
 * ângulos têm marcador sazonal/vago, o brief é FRACO e deve ser substituído por
 * um recente com notícia real. PT+EN, palavra inteira. PURA e testável.
 */
const SEASONAL_VAGUE_RE =
  /\b(summer|winter|spring|autumn|fall|ver[aã]o|inverno|primavera|outono|mid-?year|meio do ano|back[- ]?to[- ]?school|volta [àa]s aulas|new[- ]?year|ano novo|fim de ano|holidays?|f[ée]rias|playlist|seasonal|season|estaç[ãa]o|temporada)\b/i;

export function looksSeasonalVague(brief: MarketBrief): boolean {
  if (!brief.angles.length) return true;
  const hits = brief.angles.filter((a) =>
    SEASONAL_VAGUE_RE.test(`${a.hook} ${a.angle}`)
  ).length;
  return hits * 2 >= brief.angles.length; // metade ou mais = sazonal/vago
}

/**
 * M-90 — o brief é FORTE o bastante pra ancorar um post news-driven? Quente
 * (hasHotNewsAngle) E NÃO sazonal/vago. É o critério de "vale a pena" tanto pra
 * ligar o newsMode quanto pra eleger um brief recente como alvo de reuso.
 */
export function isStrongNewsBrief(brief: MarketBrief): boolean {
  return hasHotNewsAngle(brief) && !looksSeasonalVague(brief);
}

// ── M-118 — VALIDADOR DE FRESCOR (mata o brief de memória de treino) ──────────
// Incidente real (2026-07-09): a chamada grounded rodava, mas o modelo NÃO usava
// a busca e respondia da MEMÓRIA — briefs citando "Paris 2024 Olympics just
// weeks away", Sora como novidade (URL de fev/2024) e hedging literal no próprio
// brief ("if one occurred"). Posts publicados viraram chacota nos comentários.
// Defesa em profundidade: (1) exigir evidência de busca real (groundingMetadata)
// na síntese; (2) este validador PURO roda em TODO brief (sintetizado, cacheado
// e reusado) e derruba ângulo com ano-calendário passado ou hedging temporal.

/** Hedging temporal = o modelo admitindo que não sabe (memória, não fato). */
const STALE_HEDGE_RE =
  /\b(if (?:one|it|any) (?:occurred|happened)|may have (?:already )?(?:ended|happened|passed)|might have (?:ended|happened)|pode(?:ria)? ter (?:acabado|terminado|encerrado|acontecido)|se (?:tiver|houver) (?:ocorrido|acontecido)|dependendo da fase)\b/i;

/**
 * Filtra ângulos com cheiro de memória velha: menção a ano-calendário ANTERIOR
 * ao ano do brief (em texto ou URL — "Euro 2024", "/2024/02/15/") ou hedging
 * temporal. Regras de saída: nada caiu → brief intacto; sobraram >=2 → brief
 * aparado; sobrou <2 tendo caído algum → null (contaminação geral: o que sobrou
 * também não é confiável). PURA e testável.
 */
export function validateBriefFreshness(
  brief: MarketBrief | null | undefined,
  dateISO: string
): MarketBrief | null {
  if (!brief) return null;
  const currentYear =
    Number((dateISO || "").slice(0, 4)) || new Date().getUTCFullYear();
  const fresh = brief.angles.filter((a) => {
    const text = `${a.hook} ${a.angle} ${a.url ?? ""}`;
    const years = text.match(/\b20\d{2}\b/g) ?? [];
    if (years.some((y) => Number(y) < currentYear)) return false;
    if (STALE_HEDGE_RE.test(text)) return false;
    return true;
  });
  if (fresh.length === brief.angles.length) return brief;
  // Sobrou pelo menos METADE (arredondando pra cima) → apara e segue (o caso
  // comum: 1 ângulo de memória misturado a fatos reais). Menos que metade =
  // contaminação geral — o que sobrou também não é confiável (review M-118).
  if (fresh.length >= Math.ceil(brief.angles.length / 2)) {
    return { ...brief, angles: fresh };
  }
  return null;
}

/**
 * M-168 — no caminho SEM grounding, a única URL confiável é a que NÓS demos
 * ao modelo (manchete confirmada do HN): qualquer outra é alucinável e cai.
 * Com allowlist vazia reproduz o comportamento antigo (remove todas). PURA.
 */
export function stripUnverifiedUrls(
  brief: MarketBrief | null,
  allowedUrls: ReadonlySet<string>
): MarketBrief | null {
  if (!brief) return null;
  return {
    ...brief,
    angles: brief.angles.map((a) => {
      if (a.url && allowedUrls.has(a.url)) return a;
      const { url: _url, ...rest } = a;
      return rest;
    }),
  };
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

  // M-168 — manchetes de IA confirmadas do HN (grátis, falha graciosa → []):
  // fato verificado com URL real pros DOIS caminhos. No grounded são material
  // extra além da busca; no sem-grounding são a ÚNICA fonte de URL permitida.
  const hnHeadlines = await fetchHackerNewsAIHeadlines();
  if (hnHeadlines.length > 0) {
    console.log(
      `[market-intel] ${hnHeadlines.length} manchete(s) confirmadas do HN no prompt (M-168)`
    );
  }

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
    // M-118 — SEM fallback pra memória: quando o grounding deveria valer e não
    // entrega fato verificado, é MELHOR ficar sem brief (o prompt de geração cai
    // no modo evergreen) do que publicar "notícia" de 2024 — incidente real.
    const groundedModel = genAI.getGenerativeModel({
      model: MODEL,
      tools: [{ google_search: {} } as unknown as Tool],
      generationConfig: { temperature: 0.7 },
    });
    const result = await groundedModel.generateContent(
      buildMarketIntelPrompt(niche, dateISO, positioning, true, hnHeadlines)
    );

    // M-118 — EVIDÊNCIA DE BUSCA REAL: ter a ferramenta ligada não obriga o
    // modelo a usá-la. Sem groundingMetadata (chunks/queries da busca), a
    // resposta veio da memória de treino → descarta. (Campo tipado no SDK —
    // se o shape mudar, isso vira erro de compilação, não aceite silencioso.)
    const meta = result.response.candidates?.[0]?.groundingMetadata;
    const usedSearch = Boolean(
      (meta?.groundingChunks?.length ?? 0) > 0 ||
        (meta?.webSearchQueries?.length ?? 0) > 0
    );
    if (!usedSearch) {
      throw new Error(
        "market-intel: resposta grounded SEM busca real (memória de treino) — descartada"
      );
    }

    const brief = validateBriefFreshness(
      parseMarketBrief(result.response.text(), niche, dateISO),
      dateISO
    );
    if (!brief) {
      throw new Error(
        "market-intel: brief grounded reprovou no validador de frescor — descartado"
      );
    }
    return brief;
  }

  // Caminho SEM grounding (só quando desligado explicitamente por env): a
  // memória do modelo não tem fonte verificável → URL alucinável é REMOVIDA
  // (M-110 exigia URL só do caminho grounded). M-168 abre UMA exceção
  // determinística: URL idêntica a uma manchete confirmada do HN que NÓS
  // colocamos no prompt é fato real e sobrevive. Frescor validado igual.
  const model = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.8,
    },
  });

  const result = await model.generateContent(
    buildMarketIntelPrompt(niche, dateISO, positioning, false, hnHeadlines)
  );
  const parsed = parseMarketBrief(result.response.text(), niche, dateISO);
  const allowedUrls = new Set(
    hnHeadlines.flatMap((h) => (h.url ? [h.url, h.hnUrl] : [h.hnUrl]))
  );
  const stripped = stripUnverifiedUrls(parsed, allowedUrls);
  const brief = validateBriefFreshness(stripped, dateISO);
  if (!brief) {
    throw new Error("market-intel: resposta da IA inválida ou sem frescor");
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
    // 1) Cache hit (e DENTRO do TTL de 6h)? senão sintetiza e persiste.
    // M-118 — o cache TAMBÉM passa no validador de frescor: um brief contaminado
    // por memória de treino (caso real: "Paris 2024" cacheado em 2026) é tratado
    // como MISS e sobrescrito pela síntese nova.
    let brief = validateBriefFreshness(
      await readCachedBrief(normalizedNiche, dateISO),
      dateISO
    );
    if (!brief) {
      try {
        brief = await synthesizeMarketBrief(
          normalizedNiche,
          dateISO,
          positioning
        );
      } catch (err) {
        // M-118 — síntese sem fato VERIFICADO (grounding não buscou / frescor
        // reprovou) → reusa o brief recente com notícia real (validado); sem
        // nenhum, a geração segue SEM market_pulse (evergreen honesto) — nunca
        // com "notícia" da memória do modelo.
        console.warn(
          `[market-intel] síntese descartada (${err instanceof Error ? err.message.slice(0, 120) : "erro"}) — tentando reuso de brief recente real`
        );
        return await readRecentHotBrief(normalizedNiche, dateISO);
      }
      const { db } = await import("../db/client.js");
      // AUD-F9 — onConflictDoUpdate (era DoNothing): o MISS pode ser um brief do
      // mesmo dia porém VENCIDO (>6h) que ainda ocupa a linha (niche, briefDate).
      // Sobrescrevemos brief + createdAt pra que a pauta ATUAL substitua a velha;
      // com DoNothing a linha vencida permaneceria e o TTL nunca "pegaria". Em
      // corrida entre contas do mesmo nicho o UPDATE é idempotente (mesma pauta do
      // dia) — sem risco de perder dado.
      await db
        .insert(marketIntel)
        .values({
          id: randomUUID(),
          niche: normalizedNiche,
          briefDate: dateISO,
          brief: JSON.stringify(brief),
        })
        .onConflictDoUpdate({
          target: [marketIntel.niche, marketIntel.briefDate],
          set: { brief: JSON.stringify(brief), createdAt: new Date() },
        });
    }

    // M-90 — se o brief de hoje é SAZONAL/VAGO ("Verão da IA" — sinal do fallback
    // sem grounding quando a quota estoura), REUSA o brief recente com NOTÍCIA
    // REAL (até MAX_BRIEF_REUSE_DAYS atrás) em vez de postar moldura inventada.
    // Mantém o conteúdo ancorado em FATO grande/real (queixa direta do fundador).
    if (brief && looksSeasonalVague(brief)) {
      const recentHot = await readRecentHotBrief(normalizedNiche, dateISO);
      if (recentHot) return recentHot;
    }

    return brief;
  } catch {
    // Em corrida (outra conta inseriu primeiro) ou falha transitória, tenta
    // reler o cache uma última vez antes de desistir (validando frescor — M-118).
    try {
      return validateBriefFreshness(
        await readCachedBrief(normalizedNiche, dateISO),
        dateISO
      );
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
    // AUD-F9 — respectTtl=false: este leitor NUNCA sintetiza (roda depois da
    // geração de conteúdo, que já criou/atualizou o brief do dia). O mood da
    // trilha muda devagar; um brief levemente vencido ainda dá um mood válido —
    // melhor que null (que cairia no mood padrão do nicho). O TTL de 6h vale pra
    // FRESCOR DE PAUTA (getOrCreateDailyBrief), não pra escolha de trilha.
    const brief = await readCachedBrief(normalized, dateISO, false);
    return brief?.music?.mood ?? null;
  } catch {
    return null;
  }
}

/**
 * Lê e parseia o brief cacheado (ou null).
 *
 * AUD-F9 — `respectTtl` (default true): quando ligado, um brief mais VELHO que
 * BRIEF_TTL_MS (6h) é tratado como MISS (retorna null → o caller regenera com
 * notícia fresca). Desligado no leitor de mood de trilha (getCachedMusicTrend):
 * lá um mood um pouco vencido é aceitável e não vale forçar síntese.
 */
async function readCachedBrief(
  niche: string,
  dateISO: string,
  respectTtl = true
): Promise<MarketBrief | null> {
  const { db } = await import("../db/client.js");
  const rows = await db
    .select({ brief: marketIntel.brief, createdAt: marketIntel.createdAt })
    .from(marketIntel)
    .where(and(eq(marketIntel.niche, niche), eq(marketIntel.briefDate, dateISO)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  // AUD-F9 — TTL: brief vencido (>6h) = MISS → regera (assunto ATUAL, não a
  // pauta da madrugada). `createdAt` é timestamp do Postgres → Date.
  if (respectTtl && row.createdAt instanceof Date) {
    const ageMs = Date.now() - row.createdAt.getTime();
    if (ageMs > BRIEF_TTL_MS) return null;
  }

  return parseMarketBrief(row.brief ?? null, niche, dateISO);
}

/** M-90 — quantos dias atrás procurar um brief com notícia real ao reaproveitar. */
const MAX_BRIEF_REUSE_DAYS = 5;

/**
 * M-90 — o brief recente (até MAX_BRIEF_REUSE_DAYS ANTES de hoje, mais novo
 * primeiro) que tem ângulo QUENTE (evento/lançamento/notícia real). Usado quando
 * o brief do dia caiu no fallback sazonal — reusar fato real recente é MUITO
 * melhor que postar "Verão da IA". Datas são "YYYY-MM-DD" (ordena lexicograf.).
 * Nunca lança.
 */
async function readRecentHotBrief(
  niche: string,
  beforeDateISO: string
): Promise<MarketBrief | null> {
  try {
    const { db } = await import("../db/client.js");
    const rows = await db
      .select({ briefDate: marketIntel.briefDate, brief: marketIntel.brief })
      .from(marketIntel)
      .where(
        and(eq(marketIntel.niche, niche), lt(marketIntel.briefDate, beforeDateISO))
      )
      .orderBy(desc(marketIntel.briefDate))
      .limit(MAX_BRIEF_REUSE_DAYS);
    for (const row of rows) {
      // M-118 — frescor validado contra a data do PRÓPRIO brief reusado (um
      // brief de 05/07 citando 2024 é memória velha do mesmo jeito).
      const b = validateBriefFreshness(
        parseMarketBrief(row.brief, niche, row.briefDate),
        row.briefDate
      );
      if (b && isStrongNewsBrief(b)) return b; // quente E não-sazonal E fresco
    }
    return null;
  } catch {
    return null;
  }
}
