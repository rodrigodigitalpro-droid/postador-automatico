// src/generation/gemini-client.ts
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ResponseSchema, Schema } from "@google/generative-ai";
import type { ClientConfig } from "../schemas/client-config.js";
import type {
  Strategy,
  EditorialPick,
} from "../orchestration/editorial-planner.js";
import { GeneratedContentSchema, type GeneratedContent } from "../schemas/generated-content.js";
import { type ContentPlan, parseContentPlan } from "./talkinghead-planner.js";
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildRefineSystemPrompt,
  buildRefineUserPrompt,
} from "./build-prompt.js";
import { scoreContentQuality } from "./quality-gate.js";
// M-201 — bloco <anti_formula>: aberturas/CTAs já usadas + cota de posts sem
// pergunta final. A lane diária é a que mais produz legenda, então ficar de
// fora dela tornaria a régua quase decorativa.
import { buildFormulaPromptBlock } from "./formula-guard.js";
import {
  optimizeContent,
  DEFAULT_OPTIMIZE_CONFIG,
} from "./content-optimizer.js";
// M-218 — a denylist de tema genérico (M-167/M-169) age no RASCUNHO, antes do
// otimizador: tema banido custa 1 chamada extra (novo draft) em vez de ~4.
import {
  evaluateGeneratedContent,
  hasGenericThemeViolation,
  buildGenericThemeRetryNote,
} from "./anti-slop-guard.js";
import { envFlag, envInt } from "../config/env.js";
// M-136 — resiliência de quota extraída pro módulo-folha model-fallback.ts
// (o quality-gate também precisa dela; importar daqui criaria ciclo). Os
// aliases preservam os nomes internos históricos deste arquivo.
import {
  GEMINI_PRIMARY_MODEL as MODEL,
  withQuotaBackoff,
  withModelFallback,
} from "./model-fallback.js";

// Re-export de COMPATIBILIDADE (M-136): visual-qa, tweet-reel-copy e
// radar-phrase importam withModelFallback deste arquivo — seguem funcionando.
export { withModelFallback } from "./model-fallback.js";

// Temperatura alta favorece hooks criativos e variedade; o schema + auto-crítica
// mantêm a saída sob controle.
const TEMPERATURE = Number(process.env.GEMINI_TEMPERATURE ?? "0.95");

// Loop de auto-crítica ligado por padrão (1 chamada extra). Desligar com "0"/"false".
const REFINE_ENABLED = !["0", "false", "off"].includes(
  (process.env.CONTENT_REFINE ?? "on").toLowerCase()
);

/**
 * Contexto opcional de estratégia de marca: quando presente, condiciona a
 * geração (e o refino) ao pilar/etapa/intenção e à voz da marca.
 */
export type StrategyContext = { strategy: Strategy; pick: EditorialPick };

function getGeminiClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY env var is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

// ============================================================
// TALKING-HEAD (W-41) — transcrição com timestamps por palavra via Gemini.
// O motor NÃO usa faster-whisper (Python pesado): pede ao Gemini (modelo de
// áudio) os timestamps por palavra direto da mídia inline (base64). É o insumo
// da legenda KARAOKÊ e dos cortes da EDL em buildTalkingHeadVideo.
// ============================================================

/** Modelo de transcrição (override por env). gemini-2.5-flash aceita áudio/vídeo inline. */
const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL ?? "gemini-2.5-flash";

/** Uma palavra com seus timestamps em SEGUNDOS (start/end). */
export interface TranscribedWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptionResult {
  words: TranscribedWord[];
  /** Texto completo (palavras concatenadas) — útil para derivar prompts de b-roll. */
  text: string;
}

/**
 * Extrai o maior bloco `{...}` plausível de uma resposta possivelmente suja
 * (markdown fence, texto antes/depois). Retorna a string JSON ou null.
 */
function extractLargestJsonBlock(raw: string): string | null {
  const text = raw.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  // Tentativa direta primeiro (resposta limpa).
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return null;
  return text.slice(first, last + 1);
}

/**
 * Transcreve áudio/vídeo retornando timestamps POR PALAVRA via Gemini.
 *
 * Envia a mídia inline (base64) e pede JSON {words:[{word,start,end}]} em
 * segundos. Parse robusto: tenta JSON.parse direto, depois extrai o maior bloco
 * `{...}`. Filtra palavras sem texto ou com timestamps inválidos.
 *
 * @param mediaBuffer - bytes do áudio ou vídeo (o vídeo do rosto enviado pelo usuário)
 * @param mimeType - ex.: "video/mp4", "audio/mpeg"
 * @returns { words, text } — words ordenadas por start; text = palavras concatenadas
 * @throws Error se a API falhar ou se nenhuma palavra válida for extraída
 */
/**
 * AUD-F9 — teto de tamanho da mídia enviada inline. O buffer inteiro vira base64
 * na memória (`mediaBuffer.toString('base64')` ~+33%), então um vídeo grande pode
 * estourar a RAM do worker (OOM). Barramos ANTES do base64 com um erro AMIGÁVEL.
 * (Streaming/Files API fica pra depois — fora do escopo desta fase.)
 */
const MAX_TRANSCRIBE_BYTES = 200 * 1024 * 1024; // 200 MB

export async function transcribeAudioWithTimestamps(
  mediaBuffer: Buffer,
  mimeType: string
): Promise<TranscriptionResult> {
  // AUD-F9 — guard de OOM: recusa mídia acima de 200MB com mensagem clara ANTES
  // de materializar o base64 (que dobraria o pico de memória). Mensagem amigável
  // em pt-BR pro usuário saber que precisa enviar um arquivo menor.
  if (mediaBuffer.length > MAX_TRANSCRIBE_BYTES) {
    const mb = Math.round(mediaBuffer.length / (1024 * 1024));
    throw new Error(
      `Vídeo muito grande para transcrição (${mb} MB > 200MB) — envie um arquivo menor.`
    );
  }

  const genAI = getGeminiClient();
  const model = genAI.getGenerativeModel({
    model: TRANSCRIBE_MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0, // transcrição é determinística — sem criatividade
    },
  });

  const prompt =
    "Transcreva o ÁUDIO desta mídia em português do Brasil com timestamps POR PALAVRA. " +
    "Responda APENAS JSON válido, sem markdown, exatamente neste formato: " +
    '{"words":[{"word":"<palavra>","start":<segundos>,"end":<segundos>}]} . ' +
    "Os campos start e end são números em SEGUNDOS (decimais), relativos ao início da mídia. " +
    "Inclua TODAS as palavras faladas na ordem em que ocorrem. Não agrupe; uma entrada por palavra. " +
    "Não adicione pontuação isolada como palavra. Não escreva nada fora do JSON.";

  const result = await withQuotaBackoff(() =>
    model.generateContent([
      { text: prompt },
      {
        inlineData: {
          mimeType,
          data: mediaBuffer.toString("base64"),
        },
      },
    ])
  );

  const rawText = result.response.text();

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.trim());
  } catch {
    const block = extractLargestJsonBlock(rawText);
    if (!block) {
      throw new Error(
        `Gemini transcribe retornou JSON inválido: ${rawText.slice(0, 200)}`
      );
    }
    try {
      parsed = JSON.parse(block);
    } catch {
      throw new Error(
        `Gemini transcribe: bloco JSON irrecuperável: ${block.slice(0, 200)}`
      );
    }
  }

  const rawWords =
    (parsed as { words?: unknown })?.words ??
    (Array.isArray(parsed) ? parsed : null);
  if (!Array.isArray(rawWords)) {
    throw new Error("Gemini transcribe: campo 'words' ausente ou não é array");
  }

  const words: TranscribedWord[] = [];
  for (const w of rawWords) {
    if (!w || typeof w !== "object") continue;
    const rec = w as Record<string, unknown>;
    const word = typeof rec.word === "string" ? rec.word.trim() : "";
    const start = Number(rec.start);
    const end = Number(rec.end);
    if (!word) continue;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end < start) continue;
    words.push({ word, start, end });
  }

  if (words.length === 0) {
    throw new Error("Gemini transcribe: nenhuma palavra válida na resposta");
  }

  // Garante ordem cronológica (a EDL e a legenda assumem words ordenadas).
  words.sort((a, b) => a.start - b.start);

  return { words, text: words.map((w) => w.word).join(" ") };
}

/**
 * W-41 (talking-head) — gera uma MANCHETE-GANCHO curta (≤12 palavras, CAIXA
 * ALTA, sem pontuação final) a partir da transcrição do reel, para a CAPA
 * dramática. Resume a 1ª ideia do roteiro num gancho de capa de revista.
 *
 * Degradação graciosa: em QUALQUER falha (sem chave, rede, vazio) cai para uma
 * manchete derivada localmente da própria transcrição (1ª frase truncada) —
 * NUNCA lança. Retorna sempre uma string não-vazia em caixa alta.
 */
export async function generateReelHeadline(transcript: string): Promise<string> {
  const fallback = localHeadlineFallback(transcript);
  const clean = (transcript ?? "").trim();
  if (!clean || !process.env.GEMINI_API_KEY) return fallback;

  try {
    const genAI = getGeminiClient();
    const model = genAI.getGenerativeModel({
      model: MODEL,
      generationConfig: { temperature: 0.7 },
    });
    const prompt =
      "Você é editor de capas virais. A partir da transcrição abaixo de um reel, " +
      "escreva UMA manchete-gancho curta em português do Brasil que pare o scroll. " +
      "Regras: NO MÁXIMO 12 palavras, CAIXA ALTA, sem aspas, sem emoji, sem hashtag, " +
      "sem pontuação final. Responda APENAS com a manchete, nada mais.\n\n" +
      `Transcrição:\n"""${clean.slice(0, 1200)}"""`;
    const result = await withQuotaBackoff(() => model.generateContent(prompt));
    const headline = normalizeHeadline(result.response.text());
    return headline || fallback;
  } catch (err) {
    console.warn(
      `[gemini-client] manchete da capa falhou, usando fallback local: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return fallback;
  }
}

/** Normaliza a saída do modelo em manchete: 1ª linha, sem markdown/aspas/pontuação final, caixa alta, ≤12 palavras. */
function normalizeHeadline(raw: string): string {
  const firstLine = (raw ?? "")
    .trim()
    .replace(/^```[a-z]*\n?/i, "")
    .replace(/\n?```$/i, "")
    .split(/\r?\n/)[0]
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\*\*|\*|`/g, "")
    .trim();
  if (!firstLine) return "";
  const words = firstLine.split(/\s+/).filter(Boolean).slice(0, 12);
  return words
    .join(" ")
    .toUpperCase()
    .replace(/[.!?…,;:\s]+$/u, "")
    .trim();
}

/** Manchete derivada da própria transcrição quando a IA não está disponível. */
function localHeadlineFallback(transcript: string): string {
  const clean = (transcript ?? "").trim().replace(/\s+/g, " ");
  if (!clean) return "ASSISTA ATÉ O FIM";
  const sentence = clean.split(/(?<=[.!?])\s/)[0] || clean;
  return normalizeHeadline(sentence) || "ASSISTA ATÉ O FIM";
}

// M-225 — a instrução JSON é montada por BLOCOS de formato. A concatenação de
// todos, na ordem abaixo, é BYTE A BYTE o texto histórico (teste por hash): sem
// a flag JSON_INSTRUCTION_SCOPED nada muda. Com a flag e um formato forçado, só
// os blocos daquele formato vão no systemInstruction (~-60% de tokens de
// entrada no carrossel/imagem). Ao editar um bloco, atualize o hash do teste.
const JSON_HEADER = `
You MUST respond with ONLY valid JSON matching exactly one of these structures (no text outside the JSON):

`;

const JSON_BLOCK_IMAGE = `For image format:
{"format":"image","script":"<one scroll-stopping line to overlay>","caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...],"imageQuery":"<2-4 EN keywords for a real, on-topic background photo>"}

`;

const JSON_BLOCK_CAROUSEL = `For carousel format (default visual — short punchy slides):
{"format":"carousel","slides":["<hook slide>","<point>","...","<CTA slide>"],"caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...],"imageQuery":"<2-4 EN keywords for a real, on-topic background photo>"}

For carousel in THREAD / "fio" style (tweet-card visual — see <thread_format>; each slide is a SHORT TWEET, not a 7-word phrase):
{"format":"carousel","template":"thread","slides":["<tweet 1 = hook>","<tweet 2>","...","<tweet N = payoff + CTA>"],"caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...]}

For carousel in DRAMATIC / TYPOGRAPHIC style (M-179 — bold text over the account's OWN dark Nebula identity; ZERO photos — see <dramatic_format>; positional "::" convention):
{"format":"carousel","template":"dramatic","slides":["<cover = curiosity-gap hook, 5-8 words, no ::>","<slide 2 = SECOND independent hook>","<Título::subtítulo curto>","<Título::subtítulo curto>","<savable recap, no ::>","<engagement question::COMMAND WORD (COMENTA/SALVA/COMPARTILHA/SEGUE) — NEVER promise to send links/guide/material via comment or DM>"],"caption":"<caption with CTA>","hashtags":["<tag1>","<tag2>",...],"sourceProof":{"publisher":"<news outlet name>","headline":"<the REAL headline, faithful — never sensationalized>","dateISO":"<YYYY-MM-DD if sure, else omit>","url":"<the [source: ...] URL from <market_pulse> copied EXACTLY>"}}
CAROUSEL IS TYPOGRAPHIC (M-179): the generated carousel has NO photos, so do NOT emit "slideQueries", "slideDomains" or "imageQuery" for it — leave them out entirely (or empty). Those image fields belong ONLY to "image" and "video" formats. The carousel's identity is the account's dark gradient (cyan+violet) + big type; the engine never searches a photo for it. Keep "sourceProof" only for a news carousel with a real [source: ...] tag (see below).
"sourceProof" (DRAMATIC news carousels ONLY — OPTIONAL, OMIT it otherwise): a structured reference to a REAL external source so the renderer can draw a small "documentary proof" card. Emit it ONLY when a <market_pulse> angle you build on carries a "[source: <url>]" tag; copy publisher/headline/url FAITHFULLY from that angle. NEVER invent a publisher, a headline, or a URL, and NEVER sensationalize the headline. The engine cross-checks "url" against the brief and DISCARDS the whole sourceProof if it does not match (the post then ships without the proof slide — it never blocks). This is the ONLY place a real, brief-backed URL may appear; do NOT write URLs in slides/caption. Omit the field entirely for any non-news carousel or when the brief has no source tag.
"slideDomains" / "slideQueries" (LEGACY — M-179): these were the per-slide logo domain and per-slide background-photo query of the OLD photo-illustrated carousel. The generated carousel is now 100% TYPOGRAPHIC and uses NO photos, so for "format":"carousel" you MUST NOT emit them — leave both out (the engine ignores them for the typographic template anyway). The fields remain in the schema ONLY for backward compatibility with legacy callers; they are never requested for a new carousel.

`;

const JSON_BLOCK_VIDEO = `For video format (@odanilogato doutrina — see <format_playbook> video beats):
{"format":"video","hookFrase":"<5-9 word ALL-CAPS anchor phrase in BRAZILIAN PORTUGUESE for the RED HOOK BANNER (promise/shock/question, no final punctuation, NO English words — translate 'agents'->'agentes' etc.; keep only real product names like ChatGPT/Gemini)>","script":"<30-45s narration, ~80-115 words MAX, as ONE cohesive video (HOOK → BODY → CTA, in that order): open loop → 3-5 stacked value items with proof, each line SEWN into the next (no CTA/follow/interaction anywhere in the body) → a SINGLE final CTA at the very end (follow + 'os links estão na legenda' IF there are real links, else pure engagement; NEVER 'link na bio', NEVER invent a URL), written for the ear — keep it TIGHT, do NOT pad to fill time. COMPLETENESS RULE (M-112c, founder feedback): NEVER state a capability without its concrete HOW — every claim names the tool AND the action (\"no app do ChatGPT: escreve a cena e o vídeo sai pronto\"). A claim that teases without delivering (\"agora dá pra criar vídeo no navegador\" with no how) is an INCOMPLETE beat — forbidden>","caption":"<caption with CTA; if the post cites real linkable resources, LIST the real links here>","hashtags":["<tag1>","<tag2>",...],"imageQuery":"<2-4 EN keywords for a real, on-topic background photo>","musicMood":"<one of: energetic|uplifting|chill|cinematic|dark|electronic|acoustic>","brollQueries":["<2-5 EN words of WHAT to show for sentence 1 of the script>","<...for sentence 2>","..."],"brollDomains":["<official root domain if sentence 1 names a tool, e.g. canva.com; for a FEATURE/product of a known company use the PARENT product domain (Gemini Spark->gemini.google.com, Claude Cowork->claude.ai), else \"\">","..."],"sceneLabels":["<2-4 word ALL-CAPS label SPECIFIC to sentence 1's CONTENT, e.g. \"VAZAMENTO NA ANTHROPIC\", \"3 FERRAMENTAS GRÁTIS\", \"R$ 0 POR MÊS\"; \"\" if no strong specific label>","<...for sentence 2>","..."]}

`;

const JSON_NOTE_MUSIC_MOOD = `The "musicMood" (video only) is the BACKGROUND-MUSIC vibe that MATCHES THIS VIDEO'S TONE — pick EXACTLY one of: energetic, uplifting, chill, cinematic, dark, electronic, acoustic. Match the content's feeling: hype/tips/listicle => energetic or electronic; inspirational/transformation => uplifting; calm tutorial/storytelling => chill or acoustic; serious/cautionary/"dark side" => cinematic or dark. It is NOT the niche default — it is THIS post's mood.

`;

const JSON_NOTE_IMAGE_QUERY = `The "imageQuery" is 2-4 ENGLISH keywords for the stock-photo search that picks THIS post's background. M-121 (founder's rule after a real miss): it is the LITERAL SCENE OF THE HOOK, not the post's general theme — the image must answer "what is this post about?" before the reader reads a word. Hook "sua IA não funciona? o problema é seu processo bagunçado" -> "messy desk chaotic paperwork laptop" (a random artistic portrait of a person is WRONG); hook about a tool -> the tool's device/screen in use. M-125 (second real miss — harden further): the scene must contain THE HOOK'S OBJECT AS IT EXISTS IN REALITY, never a look-alike physical analog of a digital thing. A hook about a PDF / digital document / e-book lives on a SCREEN -> "person reading document laptop screen" (NEVER a physical book or paper stack — real published mistake: the post "PARE DE LER PDF GIGANTE" shipped with a photo of a PHYSICAL BOOK, the exact object the hook tells the reader to leave behind); a hook about an app -> the phone/screen RUNNING that app; a hook about a chatbot -> the chat UI on a device. Before emitting the query, ask: "does this scene show the hook's object the way the reader actually experiences it?" — if not, rewrite the query. Make it a REAL, concrete, photographable scene (e.g. "person planning week calendar", "hands typing laptop cafe", "team meeting whiteboard") — never abstract, never "robot"/"futuristic"/"AI brain", never a person portrait disconnected from the action. NEVER an unrelated stock cliché — no animals, pets, wildlife, nature/landscape, or random objects that have nothing to do with the post. Omit it only for thread/"fio" posts (they use no photo).

`;

const JSON_NOTE_BROLL = `The "brollQueries"/"brollDomains" (video ONLY) personalize the moving B-ROLL per scene. Split your "script" into its sentences; for EACH sentence (in the SAME order, one entry per sentence) give "brollQueries[i]" = 2-5 ENGLISH keywords for the concrete clip/UI that ILLUSTRATES what that sentence says (e.g. "chatgpt code editor screen", "person editing video canva", "hand scheduling phone calendar") — concrete and on-topic, NEVER a generic cliché (no animals, nature, "robot", "futuristic AI"). When a sentence names a REAL, recognizable tool/app/brand, put its official root domain (lowercase, no http/www, e.g. "canva.com", "chatgpt.com") in "brollDomains[i]" so the reel can show the tool's REAL UI; use "" for sentences that don't name a tool. Give the canonical domain you are sure of — a wrong domain is worse than none. These apply ONLY to "video"; omit for other formats.

`;

const JSON_NOTE_SCENE_LABELS = `The "sceneLabels" (video ONLY) is the small ALL-CAPS KICKER stamped over each scene of the reel — one entry per sentence of the "script", in the SAME order, mirroring "brollQueries". Each "sceneLabels[i]" is a 2-4 WORD label that is SPECIFIC TO THE CONTENT of that sentence — the concrete thing, tool, number, or fact that scene is about (e.g. "VAZAMENTO NA ANTHROPIC", "3 FERRAMENTAS GRÁTIS", "R$ 0 POR MÊS", "GEMINI 3 CHEGOU", "SEM CARTÃO DE CRÉDITO"). It must add real information a viewer couldn't already read in the caption. If a scene has NO strong specific label, use "" — an empty label is CORRECT and the scene simply shows no kicker. FORBIDDEN: generic, content-free template labels — NEVER "O PROBLEMA", "A VERDADE", "A VIRADA", "ATENÇÃO", "IMPORTANTE", "OLHA ISSO", "A SOLUÇÃO", "O SEGREDO", "SPOILER", "PLOT TWIST", "RESUMINDO", "NA PRÁTICA", "FICA LIGADO", or any other label that could sit on ANY reel. Write them in BRAZILIAN PORTUGUESE (same anglicism rule as hookFrase — keep only real product names). This applies ONLY to "video"; omit for other formats.

`;

const JSON_FOOTER = `Respond with valid JSON only. No markdown code blocks. No explanation.`;

/** Texto histórico (todos os formatos) — usado sempre que a flag M-225 está OFF. */
export const JSON_INSTRUCTION =
  JSON_HEADER +
  JSON_BLOCK_IMAGE +
  JSON_BLOCK_CAROUSEL +
  JSON_BLOCK_VIDEO +
  JSON_NOTE_MUSIC_MOOD +
  JSON_NOTE_IMAGE_QUERY +
  JSON_NOTE_BROLL +
  JSON_NOTE_SCENE_LABELS +
  JSON_FOOTER;

/**
 * M-225 — blocos de cada formato, na MESMA ordem relativa do texto histórico.
 * A nota de imageQuery vale p/ image e video (o carrossel é tipográfico, M-179,
 * e o próprio bloco dele manda NÃO emitir imageQuery).
 */
const JSON_BLOCKS_BY_FORMAT: Record<string, readonly string[]> = {
  image: [JSON_BLOCK_IMAGE, JSON_NOTE_IMAGE_QUERY],
  carousel: [JSON_BLOCK_CAROUSEL],
  video: [
    JSON_BLOCK_VIDEO,
    JSON_NOTE_MUSIC_MOOD,
    JSON_NOTE_IMAGE_QUERY,
    JSON_NOTE_BROLL,
    JSON_NOTE_SCENE_LABELS,
  ],
};

/** M-225 — escopo só vale com a flag ligada E um formato conhecido. */
function scopedFormat(format?: string): string | undefined {
  if (!format || !JSON_BLOCKS_BY_FORMAT[format]) return undefined;
  return envFlag("JSON_INSTRUCTION_SCOPED", false) ? format : undefined;
}

/**
 * M-225 — instrução JSON do pedido. Sem a flag JSON_INSTRUCTION_SCOPED (default
 * OFF), ou sem formato forçado/conhecido, devolve o texto histórico idêntico.
 * Com a flag e um formato, só o cabeçalho + os blocos daquele formato + rodapé.
 */
export function buildJsonInstruction(format?: string): string {
  const scoped = scopedFormat(format);
  if (!scoped) return JSON_INSTRUCTION;
  return JSON_HEADER + JSON_BLOCKS_BY_FORMAT[scoped].join("") + JSON_FOOTER;
}

// M-225 — literais do SchemaType do SDK ("string"/"array"/"object"): o enum não
// é importado em runtime p/ não depender dele nos mocks de teste.
const S_STRING = { type: "string" } as unknown as Schema;
const S_STRING_ARRAY = { type: "array", items: S_STRING } as unknown as Schema;

function objectSchema(
  properties: Record<string, Schema>,
  required: string[]
): ResponseSchema {
  return { type: "object", properties, required } as unknown as ResponseSchema;
}

/**
 * M-225 — responseSchema por formato, COERENTE com GeneratedContentSchema
 * (mesmos campos e obrigatórios; limites de tamanho continuam no zod, que segue
 * validando tudo depois). Só com JSON_INSTRUCTION_SCOPED + JSON_RESPONSE_SCHEMA
 * (ambas default OFF) e formato forçado — schema errado vira 400 do Gemini.
 */
export function buildResponseSchema(format?: string): ResponseSchema | undefined {
  const scoped = scopedFormat(format);
  if (!scoped || !envFlag("JSON_RESPONSE_SCHEMA", false)) return undefined;
  const base = {
    format: { type: "string", format: "enum", enum: [scoped] } as unknown as Schema,
    caption: S_STRING,
    hashtags: S_STRING_ARRAY,
  };
  if (scoped === "image") {
    return objectSchema(
      { ...base, script: S_STRING, imageQuery: S_STRING },
      ["format", "script", "caption", "hashtags"]
    );
  }
  if (scoped === "carousel") {
    return objectSchema(
      {
        ...base,
        slides: S_STRING_ARRAY,
        template: {
          type: "string",
          format: "enum",
          enum: ["default", "thread", "dramatic"],
        } as unknown as Schema,
        sourceProof: {
          type: "object",
          properties: {
            publisher: S_STRING,
            headline: S_STRING,
            dateISO: S_STRING,
            url: S_STRING,
          },
          required: ["publisher", "headline", "url"],
        } as unknown as Schema,
      },
      ["format", "slides", "caption", "hashtags"]
    );
  }
  return objectSchema(
    {
      ...base,
      script: S_STRING,
      hookFrase: S_STRING,
      imageQuery: S_STRING,
      musicMood: S_STRING,
      brollQueries: S_STRING_ARRAY,
      brollDomains: S_STRING_ARRAY,
      sceneLabels: S_STRING_ARRAY,
    },
    ["format", "script", "caption", "hashtags"]
  );
}

/** Extrai e valida GeneratedContent do texto bruto retornado pelo Gemini. */
function parseGeneratedContent(text: string): GeneratedContent {
  const raw = text.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Gemini returned invalid JSON: ${raw.slice(0, 200)}`);
  }

  const validation = GeneratedContentSchema.safeParse(parsed);
  if (!validation.success) {
    throw new Error(`Generated content failed schema validation: ${validation.error.message}`);
  }

  return validation.data;
}

/**
 * Passe de auto-crítica: reenvia o rascunho ao modelo pedindo uma reescrita que
 * maximize engajamento. Se a reescrita falhar ou for inválida, retorna o rascunho
 * original (degradação graciosa — nunca derruba a geração por causa do refino).
 */
async function refineContent(
  genAI: GoogleGenerativeAI,
  clientConfig: ClientConfig,
  draft: GeneratedContent,
  strategyContext?: StrategyContext,
  critique?: string
): Promise<GeneratedContent> {
  try {
    const systemInstruction =
      buildRefineSystemPrompt(
        clientConfig,
        strategyContext?.strategy,
        strategyContext?.pick
      ) +
      "\n\n" +
      // M-225 — o refino nunca troca o formato: escopa pelo formato do rascunho.
      buildJsonInstruction(draft.format);
    const responseSchema = buildResponseSchema(draft.format);

    // M-42 — o refino roda em loop (até 3x/post). M-219 — usa o mesmo
    // withModelFallback do rascunho (antes só withQuotaBackoff, sem troca de
    // modelo): sob cota diária estourada do primário, o refino cai pro
    // GEMINI_FALLBACK_MODEL em vez de perder a otimização. O modelo é construído
    // DENTRO do callback (padrão dos outros chamadores).
    const result = await withModelFallback((modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction,
          generationConfig: {
            responseMimeType: "application/json",
            ...(responseSchema ? { responseSchema } : {}),
            temperature: 0.7, // refino é mais cirúrgico que a criação
          },
        })
        .generateContent(buildRefineUserPrompt(JSON.stringify(draft), critique))
    );
    const refined = parseGeneratedContent(result.response.text());

    // Segurança: o refino não pode trocar o formato escolhido.
    if (refined.format !== draft.format) {
      return draft;
    }
    // W-28: o refino também não pode trocar o template do carrossel
    // (fio ↔ default) — preserva o do rascunho.
    if (refined.format === "carousel" && draft.format === "carousel") {
      refined.template = draft.template;
      // M-65 #3: o refino reescreve a COPY dos slides, não as FERRAMENTAS. Preserva
      // os logos por slide (slideDomains) do rascunho — senão um round de refino
      // pode descartá-los (opcionais no schema) ou desalinhá-los, e o slide sai com
      // o logo errado/ausente (fere a honestidade da marca real).
      refined.slideDomains = draft.slideDomains;
      // M-103: mesma lógica p/ a query de imagem POR SLIDE — o refino reescreve
      // a copy, não a intenção visual de cada slide. Sem isto, um round de refino
      // descarta slideQueries (opcional) e o miolo volta à incoerência (foto do
      // tema geral, não do texto do slide).
      refined.slideQueries = draft.slideQueries;
      // M-110: preserva a REFERÊNCIA de prova documental do rascunho. O refino
      // reescreve a copy, não a fonte — e ele NÃO enxerga o <market_pulse>, então
      // um sourceProof que ele "reescrevesse" não teria como copiar a url real e
      // seria descartado no cross-check. Manter o do draft (que JÁ foi validável)
      // é o certo: a fonte é fato, não estilo.
      refined.sourceProof = draft.sourceProof;
    }
    // M-45: o refino reescreve a COPY, não a intenção da foto de fundo. Preserva
    // o imageQuery do rascunho — senão um round de refino pode descartá-lo
    // (opcional no schema) e o post cai na foto genérica do nicho.
    if ("imageQuery" in draft && draft.imageQuery && "imageQuery" in refined) {
      refined.imageQuery = draft.imageQuery;
    }
    // M-54: preserva a frase-âncora do HOOK (TARJA VERMELHA) do rascunho se o
    // refino a descartar — senão o reel cai no fallback da 1ª frase do roteiro.
    if (
      draft.format === "video" &&
      refined.format === "video" &&
      draft.hookFrase &&
      !refined.hookFrase
    ) {
      refined.hookFrase = draft.hookFrase;
    }
    // M-66: preserva o mood da trilha do rascunho se o refino o descartar
    // (senão um round de refino zera a escolha e o vídeo cai no mood do nicho).
    if (
      draft.format === "video" &&
      refined.format === "video" &&
      draft.musicMood &&
      !refined.musicMood
    ) {
      refined.musicMood = draft.musicMood;
    }
    // M-75: preserva o b-roll POR CENA do rascunho se o refino o descartar —
    // senão um round de refino zera os arrays e o reel volta ao b-roll genérico.
    if (draft.format === "video" && refined.format === "video") {
      if (draft.brollQueries && !refined.brollQueries)
        refined.brollQueries = draft.brollQueries;
      if (draft.brollDomains && !refined.brollDomains)
        refined.brollDomains = draft.brollDomains;
      // M-112 #rótulos-dinâmicos — preserva os rótulos por cena do rascunho se o
      // refino os descartar (senão a cena volta ao "sem kicker" e perde a prova
      // de conteúdo específico).
      if (draft.sceneLabels && !refined.sceneLabels)
        refined.sceneLabels = draft.sceneLabels;
    }
    return refined;
  } catch (err) {
    // Chamado até 3x/post no loop M-42 — logar (em vez de engolir mudo) ajuda
    // a diagnosticar degradação recorrente no Trigger.dev.
    console.warn(
      `[gemini-client] refino falhou (usando conteúdo anterior): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return draft;
  }
}

/**
 * Generates Instagram post content via Gemini API.
 * Uses JSON mode (responseMimeType: "application/json") for reliable structured output,
 * followed (M-42) by an optional iterative "score → critique → rewrite" optimization
 * loop that keeps the best-scoring version until the quality plateaus.
 *
 * @param clientConfig - Validated ClientConfig object
 * @param recentFormats - Optional list of recent format decisions for diversification
 * @param strategyContext - Optional active brand strategy + editorial pick. When
 *   present, both the draft and the refine pass are conditioned by the strategy.
 * @param marketPulse - Optional preformatted <market_pulse> block (Fase 2). When
 *   present, conditions the DRAFT with timely angles for the niche.
 * @param forceFormat - M-69: quando o autopilot já decidiu o formato (rodízio que
 *   garante reels), força o modelo a gerar EXATAMENTE esse formato ("image" |
 *   "carousel" | "video"). Ignorado nos fluxos sob demanda (sem rodízio).
 * @returns Validated GeneratedContent object
 */
export async function generateContent(
  clientConfig: ClientConfig,
  recentFormats?: string[],
  strategyContext?: StrategyContext,
  marketPulse?: string,
  performancePulse?: string,
  recentContent?: string,
  forceFormat?: string,
  /** M-77 — notícia do dia é o TEMA do post (não tempero). Ver buildSystemPrompt. */
  newsMode?: boolean,
  /**
   * M-201 — legendas COMPLETAS dos posts recentes (diferente de
   * `recentContent`, que é o resumo de TÓPICOS do M-185). Daqui sai o bloco
   * <anti_formula>: aberturas e perguntas finais já usadas + a cota de posts
   * sem CTA. Ausente = prompt idêntico ao de antes.
   */
  recentCaptions?: readonly string[]
): Promise<{
  content: GeneratedContent;
  quality: { score: number; notes: string } | null;
  /**
   * M-218 — true quando o rascunho caiu na denylist de tema genérico e já foi
   * refeito 1x aqui dentro (com a diretiva M-169). O chamador NÃO deve
   * regenerar de novo: se ainda violar, segue o tratamento jusante.
   */
  genericThemeRetried: boolean;
}> {
  const genAI = getGeminiClient();
  // M-201 — a lane DIÁRIA (imagem, carrossel, reel b-roll) é a que mais gera
  // legenda; deixá-la de fora tornaria o anti-fórmula quase decorativo.
  const formulaBlock = buildFormulaPromptBlock(recentCaptions ?? []);
  const userPrompt = buildUserPrompt(recentFormats, forceFormat);
  // M-225 — com forceFormat + JSON_INSTRUCTION_SCOPED, só o bloco do formato.
  const jsonInstruction = buildJsonInstruction(forceFormat);
  const responseSchema = buildResponseSchema(forceFormat);

  // M-218 — o rascunho é função do bloco anti-repetição: a regeneração por
  // tema genérico reaproveita o MESMO prompt (inclusive o <anti_formula>)
  // trocando só a diretiva.
  const generateDraft = async (
    recentForPrompt: string | undefined
  ): Promise<GeneratedContent> => {
    const baseSystemPrompt = buildSystemPrompt(
      clientConfig,
      strategyContext?.strategy,
      strategyContext?.pick,
      marketPulse,
      performancePulse,
      recentForPrompt,
      newsMode
    );
    const systemPrompt = formulaBlock
      ? `${baseSystemPrompt}

${formulaBlock}`
      : baseSystemPrompt;

    // Free tier resiliente: sob 429 persistente no flash, cai para o flash-lite
    // (pool de quota grátis separado) em vez de derrubar o post — ver withModelFallback.
    const result = await withModelFallback((modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction: systemPrompt + "\n\n" + jsonInstruction,
          generationConfig: {
            responseMimeType: "application/json",
            ...(responseSchema ? { responseSchema } : {}),
            temperature: TEMPERATURE,
          },
        })
        .generateContent(userPrompt)
    );
    return parseGeneratedContent(result.response.text());
  };

  let draft = await generateDraft(recentContent);

  // ── M-218 — TEMA GENÉRICO NO RASCUNHO → 1 NOVO DRAFT, ANTES DO OTIMIZADOR ──
  // A checagem M-169 rodava depois do otimizador completo, e a regeneração
  // refazia tudo (draft + score + refine): tema banido custava ~4 chamadas.
  // Aqui só o rascunho é refeito, uma vez, com a diretiva <banned_attempt> no
  // bloco anti-repetição. Persistiu → segue com o 2º rascunho (teve a
  // diretiva) e o jusante decide (auto descarta / manual pending). Kill
  // switch: GENERIC_THEME_DRAFT_RETRY=off devolve a regeneração ao chamador.
  let genericThemeRetried = false;
  if (envFlag("GENERIC_THEME_DRAFT_RETRY", true)) {
    const report = evaluateGeneratedContent(draft);
    if (hasGenericThemeViolation(report)) {
      const bannedHook = (draft.caption ?? "").slice(0, 200);
      console.warn(
        `[gemini-client] M-218: tema genérico banido no rascunho ("${bannedHook.slice(0, 80)}") — refazendo o rascunho 1x com diretiva`
      );
      const retryNote = buildGenericThemeRetryNote(
        bannedHook,
        report.hardViolations
      );
      // A diretiva viaja no bloco de anti-repetição (é semanticamente isso:
      // "não repita este tema") — mesmo canal do M-169.
      const retryRecent = [recentContent, retryNote]
        .filter(Boolean)
        .join("\n\n");
      genericThemeRetried = true;
      try {
        draft = await generateDraft(retryRecent);
        if (hasGenericThemeViolation(evaluateGeneratedContent(draft))) {
          console.warn(
            "[gemini-client] M-218: tema genérico PERSISTIU no novo rascunho — seguindo pro tratamento jusante (auto descarta / manual pending)"
          );
        } else {
          console.log(
            "[gemini-client] M-218: novo rascunho limpou o tema genérico"
          );
        }
      } catch (err) {
        // Novo rascunho falhou (quota/JSON) — mantém o 1º; o jusante trata.
        console.warn(
          `[gemini-client] M-218: novo rascunho falhou, mantendo o 1º: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }
  }

  if (!REFINE_ENABLED) {
    return { content: draft, quality: null, genericThemeRetried };
  }

  // M-42 — otimização iterativa "nota → crítica → reescrita": pontua o rascunho,
  // critica e reescreve mantendo SEMPRE a melhor versão, até a nota estabilizar.
  // Degradação graciosa embutida no optimizeContent (gate indisponível → 1 refino
  // simples; qualquer erro → melhor conteúdo conhecido).
  // M-221 — saída cedo: se o rascunho já tem nota >= CONTENT_OPTIMIZE_SKIP_AT
  // E está limpo no anti-slop determinístico (sem violação dura nem fraca), o
  // otimizador devolve o rascunho sem refinar. Vazio = comportamento atual.
  const skipAt = envInt("CONTENT_OPTIMIZE_SKIP_AT", -1);
  let optimizeConfig = DEFAULT_OPTIMIZE_CONFIG;
  if (skipAt >= 0) {
    const draftReport = evaluateGeneratedContent(draft);
    if (
      draftReport.hardViolations.length === 0 &&
      draftReport.softViolations.length === 0
    ) {
      optimizeConfig = { ...DEFAULT_OPTIMIZE_CONFIG, skipAtOrAbove: skipAt };
    }
  }
  const optimized = await optimizeContent(
    draft,
    (content) => scoreContentQuality(content, clientConfig.nicho),
    (content, critique) =>
      refineContent(genAI, clientConfig, content, strategyContext, critique),
    optimizeConfig
  );

  if (optimized.trajectory.length > 1) {
    console.log(
      `[gemini-client] otimização de conteúdo: ${optimized.trajectory.join(
        " → "
      )} (melhor: ${optimized.score})`
    );
  }

  // AUD-F3 — contabilidade de quota POR POST (o free tier é o binding
  // constraint): draft = 1 chamada; cada entrada na trajetória = 1 score
  // (quality-gate); cada round além da inicial = 1 refine. Dá visibilidade de
  // quanto cada post custa ANTES do 429 aparecer (grep: gemini-quota).
  const scoreCalls = optimized.trajectory.length;
  const refineCalls = Math.max(0, optimized.trajectory.length - 1);
  // M-218 — o novo rascunho por tema genérico também conta.
  const draftCalls = genericThemeRetried ? 2 : 1;
  console.log(
    `[gemini-client] gemini-quota: post gerado com ~${draftCalls + scoreCalls + refineCalls} chamadas ` +
      `(${draftCalls} draft + ${scoreCalls} score + ${refineCalls} refine)`
  );

  // M-65 #5: devolve a NOTA do otimizador junto do conteúdo. O gate do
  // enqueue-content (modo "gate") reaproveita esta nota em vez de chamar o
  // quality-gate DE NOVO (o mesmo post era avaliado 2x — desperdício de quota).
  const quality =
    optimized.score != null
      ? { score: optimized.score, notes: optimized.notes ?? "" }
      : null;
  return { content: optimized.content, quality, genericThemeRetried };
}

// ============================================================
// Opção 2 — POST DE TEXTO PURO NATIVO DO THREADS (frase de impacto).
// Threads é text-first: a maioria dos posts é texto curto e afiado. Este gerador
// produz UM post de texto (sem mídia), no tom da marca, com cadência alta e custo
// baixo (1 chamada, SEM o loop de refino do generateContent). Vai só pro Threads
// (platformSupportsFormat("threads","text")). Ver enqueue-threads-text (cron).
// ============================================================

const THREADS_TEXT_JSON_INSTRUCTION = `Return ONLY valid JSON (no markdown), EXACTLY this shape:
{"format":"text","caption":"<the Threads post text>"}`;

/** M-72 — botão de ousadia do texto do Threads (env, default "ousado"). */
const THREADS_CONTROVERSY_LEVEL = (
  process.env.THREADS_CONTROVERSY_LEVEL ?? "ousado"
).toLowerCase();

/** Linha de objetivo por nível de polêmica (escolha do fundador: ousado). */
const CONTROVERSY_LINE: Record<string, string> = {
  moderado:
    "GOAL: write a clear, OPINIONATED take that invites discussion — a strong but measured stance on a real, current fact. Spark conversation without heavy provocation. A bland, agreeable platitude is still a FAILURE.",
  ousado:
    "GOAL: write a SHORT, opinionated, CONTROVERSIAL take that SPLITS THE ROOM and sparks debate — a hot take, a contrarian read, an uncomfortable truth, a hype-buster. Make AI-interested people stop, argue in the replies, and follow the account across networks. A safe, agreeable, philosophical platitude is a FAILURE.",
  agressivo:
    "GOAL: write a PROVOCATIVE, HIGHLY DIVISIVE take that forces people to react — call out hype, herd behavior and empty 'expert' noise hard, with bite. Maximum debate and reach. (Still: real facts only; aim at ideas/hype/companies, NEVER at a real person's character.)",
};

/** 6 moldes de hook — rotacionados por seed p/ a conta não soar como bot de 1 template. */
const THREADS_HOOK_MOLDS = [
  "CONTRARIAN: state the consensus, then flip it ('todo mundo diz X — e tá errado').",
  "TWO-SIDED DEBATE: frame the real tension and leave a clear slot for the reader to pick a side.",
  "FALSE-CONSENSUS BREAK: call out a belief everyone repeats but few have checked.",
  "STATUS / FOMO: the thing that just happened that the reader can't afford to have missed.",
  "INSIDER READ: the non-obvious take someone actually using the tool would have.",
  "CALLOUT / PREDICTION: a bold, falsifiable claim about where this is heading.",
];

/**
 * Prompt do post de texto puro do Threads. PURA (exportada p/ teste). M-72 —
 * agora é ATUAL (ciente da data + ancorada no <market_pulse> grounded), POLÊMICA/
 * VIRAL (take com opinião forte sobre fato real, molde de hook rotativo por seed)
 * e ESTRATÉGICA (debate → comentário → follow). Mantém as regras de CTA honesta.
 * O nicho/tom vem do systemPrompt (tom de marca).
 */
export function buildThreadsTextUserPrompt(params?: {
  /** Data de HOJE em ISO (YYYY-MM-DD). Ancora no presente e mata o "2024" de memória. */
  dateISO?: string;
  /** Seed por post (ex.: timestamp). Faz cada post do dia escolher ângulo + molde DIFERENTES. */
  variationSeed?: number;
  /** Nível de polêmica (moderado|ousado|agressivo). Default: env / "ousado". */
  controversyLevel?: string;
  /** M-118 — o <market_pulse> EXISTE no system prompt? Sem ele, a instrução de
   *  "escolha um ângulo do brief" viraria convite pra inventar notícia da
   *  memória (review): trocamos por modo evergreen explícito. Default true
   *  (compat com chamadas antigas). */
  hasMarketPulse?: boolean;
  /** M-135 — auto-conserto: o porteiro (quality-gate) reprovou a versão
   *  anterior; a reescrita recebe o texto reprovado + as notas ACIONÁVEIS do
   *  juiz e corrige EXATAMENTE aquilo (1 tentativa, decidida pelo caller). */
  critique?: { notes: string; previousCaption: string };
}): string {
  const today = params?.dateISO ?? new Date().toISOString().slice(0, 10);
  const year = today.slice(0, 4);
  const seed = params?.variationSeed ?? Date.now();
  const level = params?.controversyLevel ?? THREADS_CONTROVERSY_LEVEL;
  const goalLine = CONTROVERSY_LINE[level] ?? CONTROVERSY_LINE.ousado;
  const mold = THREADS_HOOK_MOLDS[Math.abs(seed) % THREADS_HOOK_MOLDS.length];
  // M-118 — a instrução de ângulo depende de o brief EXISTIR (review: mandar
  // "escolher do <market_pulse>" com o bloco ausente convida o modelo a
  // inventar notícia da memória — exatamente o incidente).
  const angleLine =
    params?.hasMarketPulse !== false
      ? `PICK YOUR ANGLE: from the <market_pulse> angles, choose the ONE that is most DEBATABLE right now (a real launch people are divided on, a contested claim, a hype-vs-reality tension). Prefer angle types [debate], [lançamento], [evento], [tendência] over neutral ones. Then take a clear, defensible STANCE on it — agree hard, push back hard, or reframe it provocatively — but the underlying fact MUST stay exactly as given.`
      : `NO NEWS TODAY (no <market_pulse>): write an EVERGREEN opinion post — a strong, defensible stance on a LASTING question of the niche (craft, habits, hype-vs-reality, how people misuse the tools). ZERO event references, ZERO launches, ZERO "everyone is talking about it", ZERO date claims. The edge comes from your viewpoint, not from pretend-news.`;

  // M-135 — bloco de reescrita dirigida: entra ANTES das regras (o modelo lê a
  // crítica com as regras ainda frescas por vir). Só existe no retry do
  // porteiro. Delimitação por TAGS (convenção da casa) — aspas triplas eram
  // frágeis contra conteúdo com aspas (review); e a pressão do juiz por
  // "especificidade" NUNCA pode virar licença pra inventar número (review).
  const critiqueBlock = params?.critique
    ? `REWRITE TASK (the in-house editor REJECTED the previous version — fix it): <previous_post>${params.critique.previousCaption}</previous_post> <editor_notes>${params.critique.notes}</editor_notes> Write a NEW post that fixes EXACTLY what the notes point out. Keep the angle only if the notes don't object to it; everything else (rules below) still applies in full. If the notes ask for a specific number/statistic and you do NOT have one from <market_pulse>, satisfy specificity with a NAMED tool/step instead — NEVER invent a number.`
    : "";

  return [
    `TODAY IS ${today}. This is a LIVE, native Threads post for RIGHT NOW — for this AI account.`,
    critiqueBlock,
    `HARD RULE — RECENCY: The current year is ${year}. Anchor everything in the present. NEVER write 'in 2024'/'em 2024' or frame any past year as if it were now, NEVER default to a year earlier than ${year}, and NEVER state a fact, number, date or quote you are not sure is still true today. If a line could have been posted on any random day of any year, REWRITE it until it could ONLY have been posted THIS week.`,
    `SOURCE OF TRUTH: If the <market_pulse> block is present, it is your ONLY source of current facts — build the post on ONE concrete item from it (a real, NAMED, recent launch/announcement/debate/decision). Do NOT add any number, statistic, date, or quote that is not in that block. If <market_pulse> is ABSENT, do NOT invent news: speak to the ongoing AI debate in general terms with NO date claim, NO fabricated number, and NO invented launch.`,
    `HARD RULE — NO STALE MEMORY AS NEWS (M-118): your training memory is FROZEN IN THE PAST — products you remember as "new" (a model launch, a viral demo, an event "coming up") may be OLD or even DISCONTINUED today. NEVER present anything as new/current/"everyone is talking about it" unless it is IN <market_pulse>. NEVER hedge about the state of a real-world event ("pode ter acabado", "dependendo da fase", "se ainda estiver rolando") — hedging means you DON'T have the fact, so DROP that line entirely and write about something you do have. Readers WILL call out stale takes in the comments and that destroys the account's credibility.`,
    goalLine,
    angleLine,
    `HOOK MOLD for THIS post — ${mold}`,
    `VARY ACROSS POSTS: several text posts share the same daily brief. Use the rotation seed (${seed}) and the <recent_content> block to pick a DIFFERENT angle and a DIFFERENT opening than recent posts — never reuse the same hook, tool, take, or mold twice in a row.`,
    `FORM: Threads is TEXT-FIRST. One sharp idea, 1-4 short lines, aim under 200 characters (HARD max 500) — measured: short conversational posts under ~200 chars outperform on Threads (M-141). Words ONLY — no image, no slides, no hashtag block (at most ONE natural term if it truly fits). End leaving room for people to complete/disagree — replies are the growth currency of Threads.`,
    `HOOK TEST (must pass at least 2): (a) a real, NAMED concrete thing (a real AI tool/model/company — e.g. GPT, Gemini, Claude, or a product from the brief), (b) a specific number or fact taken FROM THE BRIEF (never invented), (c) a real tension/curiosity gap, (d) a bold stance that splits the room.`,
    `CONTROVERSY, NOT DEFAMATION (HARD): the edge comes from your VIEWPOINT on a REAL, current fact — a hot take, a contrarian read, an uncomfortable truth, a hype-buster. Aim at IDEAS, decisions, hype and companies — NEVER at a real person's character. NEVER fabricate news, NEVER invent a statistic or quote, NEVER accuse a real person/company of something untrue, NEVER spread fake news.`,
    `NO VAGUE PHILOSOPHY: banned — abstract fortune-cookie lines like 'o segredo da IA é pensar como humano curioso'. If a line has no real, current, named anchor, delete it.`,
    `End with AT MOST ONE light engagement nudge — ideally a question that makes people pick a side ('concorda?', 'tô viajando?', 'qual lado você tá?') or 'comenta o seu lado' — ONLY if it fits naturally. Occasionally (NOT every post) you MAY add one honest follow line like 'sigo trazendo o que tá pegando em IA todo dia'. NEVER promise 'link na bio'/'link no perfil', NEVER promise to send anything via DM or comment, NEVER invent a URL or downloadable.`,
    `Write in Brazilian Portuguese. Sound like a real person with a strong opinion typing fast in the feed — not a brochure, not an essay, not a caption under an image.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Gera UM post de texto puro nativo do Threads (format "text"). Lança em falha
 * (sem chave, quota, JSON inválido, schema, ou se vier formato != "text") — o
 * chamador (cron) trata por conta com degradação graciosa. Modelo via
 * THREADS_TEXT_MODEL (default = MODEL).
 */
export async function generateThreadsTextPost(
  clientConfig: ClientConfig,
  marketPulse?: string,
  recentContent?: string,
  promptOpts?: {
    dateISO?: string;
    variationSeed?: number;
    controversyLevel?: string;
    /** M-135 — reescrita dirigida pelo porteiro (texto reprovado + notas). */
    critique?: { notes: string; previousCaption: string };
  },
  /** M-90 — notícia REAL do dia é o TEMA do post (não tempero). Liga o
   *  <news_directive> no systemPrompt. Decidido pelo caller (hasHotNewsAngle). */
  newsMode?: boolean,
  /** M-135 — bloco <threads_performance> já formatado (ganchos REAIS de melhor/
   *  pior engajamento da conta — ver formatThreadsPerformanceForPrompt). Entra
   *  na posição performancePulse do buildSystemPrompt. Opcional. */
  performancePulse?: string
): Promise<GeneratedContent> {
  const genAI = getGeminiClient();
  const systemPrompt = buildSystemPrompt(
    clientConfig,
    undefined,
    undefined,
    marketPulse,
    performancePulse,
    recentContent,
    newsMode
  );
  // Free tier resiliente: sob 429 persistente, cai para o flash-lite (ver
  // withModelFallback). O Threads é a saída diária mais visível do autopilot.
  const result = await withModelFallback(
    (modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction: systemPrompt + "\n\n" + THREADS_TEXT_JSON_INSTRUCTION,
          generationConfig: {
            responseMimeType: "application/json",
            temperature: TEMPERATURE,
          },
        })
        .generateContent(
          buildThreadsTextUserPrompt({
            ...promptOpts,
            // M-118 — sem brief validado, o prompt entra em modo evergreen
            // explícito (nunca "escolha do brief" com o bloco ausente).
            hasMarketPulse: Boolean(marketPulse),
          })
        ),
    process.env.THREADS_TEXT_MODEL ?? MODEL
  );
  const content = parseGeneratedContent(result.response.text());
  if (content.format !== "text") {
    throw new Error(
      `generateThreadsTextPost: esperado format "text", veio "${content.format}"`
    );
  }
  return content;
}

// ============================================================
// F1.C — PLANEJADOR DE CONTEÚDO do reel talking-head ("pensa antes de cortar").
// Analisa a transcrição (com timestamps) e decide o TRATAMENTO por trecho:
// hook/intro/CTA = avatar direto pra câmera (face-direct, sem b-roll);
// explicação/demo = b-roll demonstrativo (com brollQuery do QUE mostrar). Saída
// = ContentPlan (validado). Fallback gracioso: null → o chamador usa a EDL
// heurística (planTalkingHeadEdl). Ver talkinghead-planner / edlFromContentPlan.
// ============================================================

const TALKINGHEAD_PLAN_JSON_INSTRUCTION = `Return ONLY valid JSON (no markdown), EXACTLY:
{"hookFrase":"<5-9 word ALL-CAPS hook phrase, NO final punctuation>","trechos":[{"tipo":"hook|intro|explicacao|demo|transicao|cta|payoff","t0":<seconds>,"t1":<seconds>,"tratamento":"face-direct|broll","brollNeeded":<true|false>,"brollQuery":"<2-5 EN words of WHAT to show, only when broll>","brollDomain":"<official root domain of the tool shown, e.g. canva.com — only when the broll shows a NAMED tool/app>","zoom":<true|false>}]}`;

/** Agrupa words em sentenças (pontuação terminal) com timestamps p/ o
 * planejador. PURA. Cada linha: "[s.s-e.e] texto". Exportada p/ teste. */
export function transcriptBySentences(words: TranscribedWord[]): string {
  const END = [".", "!", "?"];
  const lines: string[] = [];
  let cur: TranscribedWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const s = cur[0].start;
    const e = cur[cur.length - 1].end;
    lines.push(`[${s.toFixed(1)}-${e.toFixed(1)}] ${cur.map((x) => x.word).join(" ")}`);
    cur = [];
  };
  for (const w of words) {
    cur.push(w);
    const tok = w.word.replace(/["”’]+$/, "");
    if (END.some((p) => tok.endsWith(p)) || cur.length >= 14) flush();
  }
  flush();
  return lines.join("\n");
}

/** Prompt do planejador (PURA, exportada p/ teste). */
export function buildTalkingHeadPlanPrompt(
  words: TranscribedWord[],
  duration: number
): string {
  return [
    `You are a senior short-form video editor. Below is the timestamped transcript (in seconds) of a ${duration.toFixed(
      1
    )}s talking-head video (one person speaking to camera).`,
    `Segment it into CONTIGUOUS "trechos" that COVER [0, ${duration.toFixed(
      1
    )}]: the first t0 = 0, the last t1 = ${duration.toFixed(
      1
    )}, and each t1 equals the next t0 (no gaps, no overlaps). Each trecho >= 2 seconds.`,
    `Decide the visual treatment per trecho:`,
    `- HOOK (opening line), INTRO, CTA and PAYOFF => tratamento "face-direct" (avatar talks STRAIGHT to camera, NO b-roll). brollNeeded=false.`,
    `- EXPLICACAO / DEMO of a tool/app/feature => tratamento "broll", brollNeeded=true, brollQuery = 2-5 ENGLISH words naming the EXACT thing to show (prefer the real tool, e.g. "canva magic studio ui", "notion ai writing"), AND brollDomain = the tool's official ROOT domain (lowercase, e.g. "canva.com", "notion.so", "chatgpt.com") so the editor shows the REAL UI instead of a generic image. Give the canonical domain you are confident about; omit it if unsure.`,
    `- TRANSICAO (short connective bridges) => "face-direct".`,
    `hookFrase = the opening promise as a 5-9 word ALL-CAPS phrase (no final punctuation).`,
    ``,
    `TRANSCRIPT:`,
    transcriptBySentences(words),
  ].join("\n");
}

/**
 * Gera o PLANO DE CONTEÚDO do talking-head via LLM. Retorna ContentPlan validado
 * ou `null` em QUALQUER falha (sem chave, quota, JSON inválido, schema) — o
 * chamador cai no fallback heurístico (planTalkingHeadEdl). NÃO lança. Modelo via
 * TALKINGHEAD_PLAN_MODEL (default = MODEL); temperatura baixa (plano, não copy).
 */
export async function planTalkingHeadContent(
  words: TranscribedWord[],
  duration: number
): Promise<ContentPlan | null> {
  if (!Array.isArray(words) || words.length === 0 || duration <= 0) return null;
  try {
    const genAI = getGeminiClient();
    const model = genAI.getGenerativeModel({
      model: process.env.TALKINGHEAD_PLAN_MODEL ?? MODEL,
      systemInstruction:
        "You turn a talking-head transcript into a per-segment editing plan. " +
        TALKINGHEAD_PLAN_JSON_INSTRUCTION,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.4,
      },
    });
    const result = await withQuotaBackoff(() =>
      model.generateContent(buildTalkingHeadPlanPrompt(words, duration))
    );
    const rawText = result.response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(
        rawText.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "")
      );
    } catch {
      const block = extractLargestJsonBlock(rawText);
      if (!block) return null;
      try {
        parsed = JSON.parse(block);
      } catch {
        return null;
      }
    }
    return parseContentPlan(parsed);
  } catch {
    return null;
  }
}
