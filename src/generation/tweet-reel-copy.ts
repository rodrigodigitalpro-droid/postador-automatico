// src/generation/tweet-reel-copy.ts
//
// M-129 — LEGENDA ESPECÍFICA DA NOTÍCIA pro tweet-reel.
//
// PROBLEMA: a legenda do tweet-reel era genérica (frase + crédito + CTA fixa
// "Curtiu? Salva e compartilha.") — desperdiça a notícia que o próprio reel
// carrega. O texto do tweet É a notícia (title do candidato, capturado pelo
// resolvedor fxtwitter): UMA chamada Gemini gera copy própria (gancho + o que
// aconteceu + CTA de engajamento) + hashtags específicas do assunto.
//
// REGRAS DA CASA (inegociáveis, espelhadas no prompt E em validação
// determinística — defesa dupla):
//   • GROUNDING DURO: só fatos presentes no texto do tweet — nada inventado,
//     nenhum número/data que não esteja lá;
//   • CTA HONESTA: 1 CTA de engajamento (pergunta OU salvar) — NUNCA
//     link-na-bio/DM/prometer material (detectHardSlopInText barra);
//   • o CRÉDITO da fonte NUNCA vem da IA — o motor appenda deterministicamente
//     (composeTweetReelCaption em src/media/tweet-reel-caption.ts), por isso o
//     prompt PROÍBE a IA de escrever crédito/URL;
//   • hashtags passam por sanitizeHashtags (denylist de genéricas + teto de 8).
//
// FALHA GRACIOSA SEMPRE: qualquer erro (sem chave, quota persistente, JSON fora
// do contrato, slop) → null → o caller cai na legenda determinística de hoje.
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback } from "./gemini-client.js";
import { detectHardSlopInText, sanitizeHashtags } from "./anti-slop-guard.js";
import { stripMarkdown } from "../orchestration/publication-row.js";

export interface TweetReelCopyInput {
  /** Texto do tweet — a NOTÍCIA (title do candidato). Única fonte de fatos. */
  tweetText: string;
  /** Frase de recontextualização que já aparece NO VÍDEO (contexto, não repetir). */
  phrase: string;
  /** @handle do autor do tweet (só contexto — o crédito é do motor). */
  author?: string | null;
  /** Nicho da conta (condiciona tom/hashtags). */
  niche?: string | null;
  /** Idioma da legenda. Default: português do Brasil. */
  language?: string;
}

export interface TweetReelCopy {
  /** Legenda curta (2-4 linhas) específica da notícia — SEM crédito/URL. */
  caption: string;
  /** Hashtags específicas do assunto, já sanitizadas (sem genéricas, ≤8). */
  hashtags: string[];
}

// Temperatura moderada: copy de notícia pede fidelidade ao fato (grounding),
// não a criatividade máxima do gerador de posts autorais (0.95).
const COPY_TEMPERATURE = 0.7;

// Guardas de forma da caption (determinísticas): abaixo do piso é lixo de
// parse ("ok"); acima do teto é redação — o formato pedido é 2-4 linhas curtas.
const MIN_CAPTION_CHARS = 20;
const MAX_CAPTION_CHARS = 600;

// As regras da casa VIVEM aqui por extenso porque o modelo só vê o prompt — a
// defesa determinística (parseTweetReelCopy) cobre quando ele desobedece.
const TWEET_REEL_COPY_SYSTEM =
  "Você escreve a LEGENDA de Instagram de um reel de notícia de uma página " +
  "brasileira sobre ferramentas de IA. O reel mostra um vídeo viral com o texto " +
  "de um tweet — o tweet é a notícia. Escreva uma legenda ESPECÍFICA desta " +
  "notícia, com 2 a 4 linhas curtas: GANCHO forte na primeira linha + o que " +
  "aconteceu. GROUNDING DURO: use SOMENTE fatos que estão no texto do tweet. " +
  "NUNCA invente nada — nenhum número, data, nome, valor ou detalhe que não " +
  "esteja literalmente lá; na dúvida, omita. O texto do tweet pode conter uma " +
  "seção '[post citado]' — ela também é parte da notícia e costuma dizer O QUE " +
  "a ferramenta/novidade faz: seja ESPECÍFICO (nomeie a feature/ferramenta em " +
  "vez de dizer 'uma função'). Escreva nomes de marca/autor de forma NATURAL, " +
  "sem @ nem underscore (escreva 'Higgsfield', nunca 'Higgsfield_ai'). " +
  "Feche com UM ÚNICO CTA de " +
  "engajamento: OU uma pergunta pro leitor, OU um convite pra salvar/" +
  "compartilhar — nunca os dois. PROIBIDO (regra da casa): prometer 'link na " +
  "bio'/'link no perfil', prometer envio por DM/direct/comentário, prometer " +
  "guia/PDF/material, escrever qualquer URL ou domínio. NÃO escreva o crédito " +
  "da fonte ('via @autor', 'fonte original') — o sistema adiciona o crédito " +
  "depois, sozinho. Sem markdown (nada de ** ou *), sem hashtag dentro da " +
  "caption. Em 'hashtags', liste de 3 a 6 hashtags ESPECÍFICAS do assunto da " +
  "notícia (ferramenta/empresa/evento nomeados), minúsculas, sem '#', as mais " +
  "específicas primeiro. NUNCA genéricas (fyp, viral, reels, ia sozinha). " +
  "Responda APENAS JSON válido, sem markdown, EXATAMENTE: " +
  '{"caption":"<legenda>","hashtags":["<tag1>","<tag2>"]}';

/** Prompt do usuário (PURA, exportada p/ teste — padrão dos vizinhos). */
export function buildTweetReelCopyPrompt(input: TweetReelCopyInput): string {
  const lines = [
    `Idioma da legenda: ${input.language?.trim() || "português do Brasil"}.`,
    input.niche?.trim() ? `Nicho da página: ${input.niche.trim()}.` : "",
    input.author?.trim()
      ? `Autor do tweet (só contexto — NÃO escreva crédito): ${input.author.trim()}.`
      : "",
    `Frase de recontextualização que já aparece NO VÍDEO (não repita literalmente): """${input.phrase.trim()}"""`,
    `Texto do tweet (a notícia — sua ÚNICA fonte de fatos):\n"""${input.tweetText.trim()}"""`,
  ].filter(Boolean);
  return lines.join("\n");
}

/**
 * Parse TOLERANTE + VALIDAÇÃO DETERMINÍSTICA (defesa dupla) da resposta do
 * modelo. PURA (testável sem rede). Retorna null pra QUALQUER coisa fora do
 * contrato:
 *   • JSON inválido / caption ausente/curta demais/longa demais;
 *   • violação DURA de slop na caption (CTA desonesta — link-na-bio/DM/oferta,
 *     URL inventada, clichê de IA, hedging temporal) via detectHardSlopInText;
 * Hashtags são toleradas ausentes ([] — a caption é o núcleo) e SEMPRE passam
 * por sanitizeHashtags (genéricas fora + teto de 8).
 */
export function parseTweetReelCopy(raw: string): TweetReelCopy | null {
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
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;

  // O IG mostra ** literalmente — limpa ANTES das guardas (mesma razão do
  // stripMarkdown na frase do buildTweetReelCaption).
  const caption =
    typeof obj.caption === "string" ? stripMarkdown(obj.caption).trim() : "";
  if (caption.length < MIN_CAPTION_CHARS || caption.length > MAX_CAPTION_CHARS) {
    return null;
  }

  // DEFESA DUPLA: o prompt proíbe, mas a trava determinística decide. Violação
  // dura → descarta a copy inteira (o caller cai na legenda determinística —
  // custo de falso-positivo é baixo e seguro).
  if (detectHardSlopInText(caption).length > 0) return null;

  const rawTags = Array.isArray(obj.hashtags)
    ? obj.hashtags
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [];
  const { hashtags } = sanitizeHashtags(rawTags);

  return { caption, hashtags };
}

/**
 * Gera a copy específica da notícia em UMA chamada Gemini (withModelFallback —
 * free tier resiliente: 429 → backoff + flash-lite). NUNCA lança: qualquer
 * falha/indisponibilidade → null e o caller usa a legenda determinística atual
 * (buildTweetReelCaption) — a montagem jamais trava por causa da copy.
 */
export async function generateTweetReelCopy(
  input: TweetReelCopyInput
): Promise<TweetReelCopy | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(
      "[tweet-reel-copy] GEMINI_API_KEY ausente — legenda específica indisponível"
    );
    return null;
  }
  // Sem o texto do tweet não há fato pra ancorar (grounding duro) — a legenda
  // específica não faz sentido; o caller segue com a determinística.
  if (!(input.tweetText ?? "").trim()) return null;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const result = await withModelFallback((modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction: TWEET_REEL_COPY_SYSTEM,
          generationConfig: {
            responseMimeType: "application/json",
            temperature: COPY_TEMPERATURE,
          },
        })
        .generateContent(buildTweetReelCopyPrompt(input))
    );
    const copy = parseTweetReelCopy(result.response.text());
    if (!copy) {
      console.warn(
        "[tweet-reel-copy] resposta fora do contrato/slop — fallback pra legenda determinística"
      );
    }
    return copy;
  } catch (err) {
    console.warn(
      `[tweet-reel-copy] geração falhou (fallback pra legenda determinística): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
