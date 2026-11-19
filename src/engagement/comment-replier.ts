// src/engagement/comment-replier.ts
//
// RESPOSTA AUTOMÁTICA A COMENTÁRIOS (v4.0 Sprint 3)
//
// Engajamento bidirecional é o sinal mais forte para o algoritmo do
// Instagram: responder comentários no tom da marca transforma o perfil de
// canal de broadcast em comunidade — e o dono não precisa fazer nada.
//
// Partes PURAS (testáveis sem rede): shouldReplyToComment, buildReplyPrompt,
// parseReplyText. Rede isolada em fetchComments/postCommentReply (Graph API)
// e generateCommentReply (Gemini).
//
// GUARDRAILS (inegociáveis, ver prompt):
//   - nunca prometer resultado de saúde/financeiro (nichos sensíveis)
//   - nunca discutir com hostis; SKIP em spam/链接
//   - curto (<= 220 chars), humano, 0-1 emoji, sem hashtag, sem link
import { GoogleGenerativeAI } from "@google/generative-ai";
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";
import type { Strategy } from "../orchestration/editorial-planner.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";
import {
  withModelFallback,
  judgeGenerationConfig,
} from "../generation/model-fallback.js";

const REPLY_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/** Comentário normalizado vindo da Graph API. */
export interface IgComment {
  id: string;
  text: string;
  username: string | null;
  timestamp: string | null;
}

/** Decide se um comentário MERECE tentativa de resposta. PURA. */
export function shouldReplyToComment(
  comment: IgComment,
  accountUsername: string | null
): boolean {
  const text = (comment.text ?? "").trim();
  if (!text) return false;
  // Nunca responder a si mesmo (inclusive respostas já dadas pela própria conta).
  if (
    accountUsername &&
    comment.username &&
    comment.username.toLowerCase() === accountUsername.toLowerCase()
  ) {
    return false;
  }
  // Spam óbvio: links no comentário.
  if (/https?:\/\/|www\./i.test(text)) return false;
  return true;
}

/**
 * Prompt do "community manager" da marca. O modelo responde com o texto da
 * resposta OU com a palavra exata SKIP (spam, hostil, sem o que agregar).
 */
export function buildReplyPrompt(input: {
  comment: IgComment;
  postCaption: string | null;
  niche: string;
  strategy?: Strategy | null;
}): string {
  const { comment, postCaption, niche, strategy } = input;
  const voiceBlock = strategy
    ? `
VOZ DA MARCA (siga à risca):
- Tom: ${strategy.voice.tone}
- Fazer: ${strategy.voice.dos.join("; ")}
- Evitar: ${strategy.voice.donts.join("; ")}
- Posicionamento: ${strategy.positioning}`
    : "";

  const captionBlock = postCaption
    ? `\nCONTEXTO DO POST (primeiras linhas):\n${postCaption.split("\n").slice(0, 3).join("\n").slice(0, 280)}`
    : "";

  return `Você é o community manager de um perfil de Instagram do nicho "${niche}". Responda ao comentário abaixo como a MARCA (1ª pessoa), em português do Brasil.
${voiceBlock}
${captionBlock}

COMENTÁRIO DE @${comment.username ?? "usuario"}:
"${comment.text.slice(0, 500)}"

REGRAS INEGOCIÁVEIS:
- Máximo 220 caracteres. Caloroso, específico ao comentário, soa humano (nada de resposta corporativa genérica).
- 0 ou 1 emoji. SEM hashtags. SEM links. NUNCA diga "link na bio" / "no perfil" nem prometa enviar algo por DM/comentário (a conta NÃO controla a bio e não entrega automático — seria promessa falsa). Se perguntarem onde comprar/saber mais, oriente a ver a LEGENDA do post ou responda de forma útil, sem prometer link.
- NUNCA prometa resultados de saúde, cura, emagrecimento garantido ou ganho financeiro. Sem conselho médico — em dúvida de saúde, sugira gentilmente um profissional.
- Se fizer sentido, termine com uma pergunta leve que convide a continuar a conversa.
- Se o comentário for spam, ofensivo, hostil, só menção a outra conta, ou não houver NADA útil a dizer: responda EXATAMENTE com a palavra SKIP.

Responda APENAS com o texto da resposta (ou SKIP). Sem aspas, sem prefixos.`;
}

/**
 * Normaliza a saída do modelo: texto limpo da resposta ou null (SKIP/ruído).
 * PURA.
 */
export function parseReplyText(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```[a-z]*\n?/, "")
    .replace(/\n?```$/, "")
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!cleaned) return null;
  if (/^skip\b/i.test(cleaned)) return null;
  // Guardrail duro de comprimento (o prompt pede 220; corta com folga).
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}...` : cleaned;
}

/** Busca os comentários de uma mídia publicada. Lança em erro da API. */
export async function fetchComments(
  mediaId: string,
  accessToken: string,
  // review M-114 — o funil DM usa 100 (máx. da Graph por página): promessa
  // publicada não pode perder quem comentou depois dos 25 primeiros.
  limit = 25
): Promise<IgComment[]> {
  const url =
    `${META_GRAPH_BASE}/${mediaId}/comments` +
    `?fields=id,text,username,timestamp&limit=${limit}&access_token=${encodeURIComponent(accessToken)}`;
  // M-219 — timeout duro (padrão da casa): um fetch pendurado na Graph não pode
  // segurar o run inteiro até o kill de maxDuration.
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const data = (await res.json()) as {
    data?: Array<{
      id?: string;
      text?: string;
      username?: string;
      timestamp?: string;
    }>;
    error?: { code?: number; message?: string };
  };
  if (!res.ok || data.error) {
    const err = new Error(
      `fetchComments falhou [${data.error?.code ?? res.status}]: ${data.error?.message ?? res.statusText}`
    );
    Object.assign(err, { metaErrorCode: data.error?.code ?? res.status });
    throw err;
  }
  return (data.data ?? [])
    .filter((c): c is { id: string; text: string } => Boolean(c.id))
    .map((c) => ({
      id: c.id,
      text: (c as { text?: string }).text ?? "",
      username: (c as { username?: string }).username ?? null,
      timestamp: (c as { timestamp?: string }).timestamp ?? null,
    }));
}

/** Publica a resposta a um comentário. Retorna o id da resposta. */
export async function postCommentReply(
  commentId: string,
  message: string,
  accessToken: string
): Promise<string> {
  const url = `${META_GRAPH_BASE}/${commentId}/replies`;
  const res = await fetch(url, {
    method: "POST",
    body: new URLSearchParams({ message, access_token: accessToken }),
    // M-219 — timeout duro, mesmo motivo do fetchComments.
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as {
    id?: string;
    error?: { code?: number; message?: string };
  };
  if (!res.ok || data.error || !data.id) {
    const err = new Error(
      `postCommentReply falhou [${data.error?.code ?? res.status}]: ${data.error?.message ?? res.statusText}`
    );
    Object.assign(err, { metaErrorCode: data.error?.code ?? res.status });
    throw err;
  }
  return data.id;
}

/**
 * Resultado discriminado da geração — o chamador trata diferente:
 *   reply       → publica e grava status='replied'
 *   skip        → IA decidiu não responder; grava status='skipped'
 *                 (idempotente: não reavalia o mesmo comentário para sempre)
 *   unavailable → falha de infra (API/quota); NÃO grava — retenta no
 *                 próximo ciclo do cron
 */
export type ReplyGeneration =
  | { kind: "reply"; text: string }
  | { kind: "skip" }
  | { kind: "unavailable" };

/** Gera a resposta via Gemini (ver ReplyGeneration). */
export async function generateCommentReply(input: {
  comment: IgComment;
  postCaption: string | null;
  niche: string;
  strategy?: Strategy | null;
}): Promise<ReplyGeneration> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("[comment-replier] GEMINI_API_KEY ausente — sem respostas");
    return { kind: "unavailable" };
  }
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    // M-219 — resiliência de quota do free tier (mesmo padrão do
    // comment-draft-writer): sob 429 persistente no primário, cai para o
    // GEMINI_FALLBACK_MODEL (pool grátis separado) em vez de virar "unavailable".
    const result = await withModelFallback(
      (modelName) =>
        genAI
          .getGenerativeModel({
            model: modelName,
            // M-223 — resposta curta sem thinking (flag GEMINI_JUDGE_THINKING)
            generationConfig: { temperature: 0.7, ...judgeGenerationConfig() },
          })
          .generateContent(buildReplyPrompt(input)),
      REPLY_MODEL
    );
    const text = parseReplyText(result.response.text());
    if (!text) return { kind: "skip" };
    // M-70 — TRAVA ANTI-SLOP: mesmo instruída, se a IA prometeu "link na bio",
    // entrega por DM/comentário ou soltou clichê de IA, NÃO publicamos a resposta
    // (skip é seguro — melhor não responder do que responder com slop em público).
    const slop = detectHardSlopInText(text);
    if (slop.length > 0) {
      console.warn(
        `[comment-replier] resposta bloqueada por anti-slop (${slop.join(", ")}): "${text}"`
      );
      return { kind: "skip" };
    }
    return { kind: "reply", text };
  } catch (err) {
    console.warn(
      `[comment-replier] geração falhou (comentário fica para o próximo ciclo): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { kind: "unavailable" };
  }
}
