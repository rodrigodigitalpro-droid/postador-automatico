// src/engagement/comment-draft-writer.ts
//
// M-182 — GERADOR DE RASCUNHO DE COMENTÁRIO PARA A PAUTA.
//
// DOUTRINA (mandato do fundador): o motor sugere, o humano comenta — automação
// de comentário em post de terceiro É PROIBIDA pela Meta e é gatilho de
// shadowban. Esta feature existe justamente para dar a alavanca SEM o risco:
// o motor gera um rascunho pronto, e o fundador comenta MANUALMENTE no post.
//
// MOLDE: segue exatamente o mesmo padrão de generateCommentReply em
// src/engagement/comment-replier.ts — loadActiveStrategy para voz da marca,
// withModelFallback para resiliência de quota (429), detectHardSlopInText como
// guarda dura, NUNCA lança (retorna null/skip em qualquer falha).
//
// REGRAS DO COMENTÁRIO (aplicadas no prompt):
//   - 1-2 frases, PT-BR, máximo ~200 caracteres — rede social, não parágrafo
//   - AGREGA: dado, experiência, discordância educada, pergunta boa
//   - NUNCA "top!", "muito bom", emoji solto, elogio vazio
//   - NUNCA menciona o @ da conta nem convida a seguir (isso é spam)
//   - NUNCA promete nada nem cita link (travas de honestidade existentes)
//   - Fala como alguém do nicho de IA que entende do assunto
//   - Se não há gancho honesto → devolve SKIP (melhor silêncio que genérico)

import { GoogleGenerativeAI } from "@google/generative-ai";
import type { Strategy } from "../orchestration/editorial-planner.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";
import {
  withModelFallback,
  GEMINI_PRIMARY_MODEL,
} from "../generation/model-fallback.js";

/** Input do gerador de rascunho. */
export interface CommentDraftInput {
  /** Texto/caption do post alvo (truncado). Pode ser null para posts só-imagem. */
  postTitle: string | null;
  /** URL do post (usada no contexto para o modelo entender de que fala). */
  postUrl: string;
  /** Autor do post (ex: "@rowancheung"). */
  postAuthor: string;
  /** Plataforma de origem. */
  platform: "instagram" | "x" | "x-text";
  /** Nicho da conta (ex: "inteligência artificial"). */
  niche: string;
  /** Estratégia de marca ativa (null → geração sem voz customizada). */
  strategy: Strategy | null;
}

/**
 * Resultado discriminado do gerador de rascunho.
 *   draft       → rascunho pronto para inserir na pauta
 *   skip        → modelo decidiu que não há gancho honesto (não insere)
 *   unavailable → falha de infra (API/quota); não insere — retenta amanhã
 */
export type DraftGeneration =
  | { kind: "draft"; text: string }
  | { kind: "skip" }
  | { kind: "unavailable" };

/**
 * Constrói o prompt do gerador de rascunho. PURA e testável.
 * Aplica todas as regras do comentário de pauta (M-182).
 */
export function buildCommentDraftPrompt(input: CommentDraftInput): string {
  const { postTitle, postUrl, postAuthor, platform, niche, strategy } = input;

  const voiceBlock = strategy
    ? `
VOZ DA CONTA (siga à risca):
- Tom: ${strategy.voice.tone}
- Fazer: ${strategy.voice.dos.join("; ")}
- Evitar: ${strategy.voice.donts.join("; ")}
- Posicionamento: ${strategy.positioning}`
    : "";

  const postBlock = postTitle
    ? `\nCONTEÚDO DO POST:\n"${postTitle.slice(0, 400)}"`
    : `\n(Post sem caption — base-se no contexto da plataforma e do autor)`;

  const platformLabel =
    platform === "instagram" ? "Instagram" : "X (Twitter)";

  return `Você é um especialista em ${niche} comentando em posts de influenciadores do nicho no ${platformLabel}.
${voiceBlock}

POST DE ${postAuthor}:
URL: ${postUrl}
${postBlock}

Escreva 1 RASCUNHO de comentário que você deixaria MANUALMENTE neste post. O objetivo é aparecer como voz relevante do nicho — comentários de qualidade levam visitas orgânicas ao perfil (método legítimo; você NÃO publica automaticamente, este texto é uma sugestão para o humano revisar e postar à mão).

REGRAS INEGOCIÁVEIS:
1. Máximo 200 caracteres. PT-BR. Tom humano e natural.
2. AGREGA algo real: um dado específico, uma experiência pessoal, uma discordância educada fundamentada, ou uma pergunta genuína que abre debate. NÃO pode ser elogio vazio ("top!", "muito bom!", "incrível!"), emoji solto ou frases genéricas.
3. NUNCA mencione seu @ (o nome do perfil comentando) nem convide a seguir (isso vira spam e destroça a estratégia).
4. NUNCA prometa resultados, links ou envio por DM. NUNCA crie expectativa que a conta não pode cumprir.
5. NUNCA invente informações sobre o post. Se não houver caption e o tema for opaco, responda SKIP.
6. Se o post não der gancho HONESTO e ESPECÍFICO para um comentário de qualidade (ex: post é propaganda, é conteúdo político divisivo, ou você repetiria o que todos vão dizer): responda EXATAMENTE com a palavra SKIP.

Responda APENAS com o texto do rascunho (ou SKIP). Sem aspas, sem prefixos, sem explicações.`;
}

/**
 * Normaliza a saída do modelo. PURA.
 * Retorna o texto limpo ou null (SKIP / ruído / muito longo).
 */
export function parseCommentDraft(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```[a-z]*\n?/, "")
    .replace(/\n?```$/, "")
    .replace(/^["']|["']$/g, "")
    .trim();

  if (!cleaned) return null;
  if (/^skip\b/i.test(cleaned)) return null;

  // Guardrail de comprimento: prompt pede 200 chars; corta com folga.
  return cleaned.length > 280 ? `${cleaned.slice(0, 277)}...` : cleaned;
}

/**
 * Gera o rascunho de comentário para a pauta (M-182) via Gemini.
 * Segue o mesmo padrão de generateCommentReply: withModelFallback (resiliência
 * 429), detectHardSlopInText (trava dura), NUNCA lança.
 */
export async function generateCommentDraft(
  input: CommentDraftInput
): Promise<DraftGeneration> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(
      "[comment-draft-writer] M-182: GEMINI_API_KEY ausente — rascunho não gerado"
    );
    return { kind: "unavailable" };
  }

  try {
    const text = await withModelFallback(async (modelName) => {
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: { temperature: 0.7 },
      });
      const result = await model.generateContent(buildCommentDraftPrompt(input));
      return result.response.text();
    }, GEMINI_PRIMARY_MODEL);

    const parsed = parseCommentDraft(text);
    if (!parsed) return { kind: "skip" };

    // Trava anti-slop: mesmo instruída, se a IA vazou CTA desonesta ou
    // clichê de IA, descartamos o rascunho (skip é seguro — melhor não
    // sugerir do que sugerir algo que envergonha a marca).
    const slopFlags = detectHardSlopInText(parsed);
    if (slopFlags.length > 0) {
      console.warn(
        `[comment-draft-writer] M-182: rascunho bloqueado por anti-slop (${slopFlags.join(", ")}): "${parsed}"`
      );
      return { kind: "skip" };
    }

    return { kind: "draft", text: parsed };
  } catch (err) {
    console.warn(
      `[comment-draft-writer] M-182: geração falhou — rascunho será omitido da pauta: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { kind: "unavailable" };
  }
}
