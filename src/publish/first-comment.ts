// src/publish/first-comment.ts
//
// M-227 — PRIMEIRO COMENTÁRIO do próprio perfil logo após publicar no IG.
//
// PORQUÊ: comentário é o sinal mais fraco do perfil (7 em 24 mil de alcance).
// Um post com ZERO comentários parece "sala vazia" — ninguém quer ser o
// primeiro. O próprio perfil abre a conversa com uma pergunta FECHADA de
// baixo atrito (uma palavra, A ou B, um número), derivada da legenda.
//
// LIMITES DA API (não tentar contornar): POST /{ig-media-id}/comments com
// `message` cria o comentário; a Graph API NÃO fixa comentário — fixar é só
// pelo app. O comment-cycle já ignora comentários da própria conta
// (shouldReplyToComment), então o motor não responde a si mesmo.
//
// Flag FIRST_COMMENT, default OFF. BEST-EFFORT: qualquer falha só loga — o
// post já saiu e nada aqui pode virar 'failed' nem retry.
import { META_GRAPH_BASE } from "./meta-api-version.js";
import { envFlag } from "../config/env.js";
import { classifyCta } from "../generation/formula-guard.js";
import { stripSystemAppends } from "./strip-system-appends.js";

/** M-227 — liga o primeiro comentário pós-publicação. Default OFF. */
export function firstCommentEnabled(): boolean {
  return envFlag("FIRST_COMMENT", false);
}

// Palavras com maiúscula que NÃO são tema (início de frase já é pulado; estas
// aparecem no meio por ênfase ou por serem pronome/artigo).
const NAO_TEMA = new Set([
  "IA", "EUA", "Brasil", "Você", "Isso", "Esse", "Essa", "Agora", "Hoje",
  "Sim", "Não", "Fonte", "Quem", "Qual", "Como", "Por", "Para", "Pra",
]);

/**
 * PURA — o "tema" nomeável da legenda: o primeiro nome próprio (ferramenta,
 * empresa) que NÃO abre frase. É o que deixa a pergunta ancorada no fato
 * ("Você usaria o Sora…") em vez de genérica. null quando não há.
 */
export function extractTopicName(caption: string): string | null {
  const texto = stripSystemAppends(caption || "")
    .split(/\n/)
    .filter((l) => !l.trim().startsWith("#") && !/^(?:🎥|💬|📸)/.test(l.trim()))
    .join("\n");
  const frases = texto.split(/(?<=[.!?:])\s+|\n+/);
  for (const frase of frases) {
    const palavras = frase.trim().split(/\s+/);
    for (let i = 1; i < palavras.length; i++) {
      const w = palavras[i].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.+-]+$/gu, "");
      if (w.length < 3 || w.length > 24) continue;
      if (!/^\p{Lu}/u.test(w)) continue;
      if (NAO_TEMA.has(w)) continue;
      return w.replace(/[.]+$/, "");
    }
  }
  return null;
}

/** Hash estável (djb2) — mesma legenda, mesma pergunta (determinístico). */
function hashEstavel(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

// A pergunta é SEMPRE a última frase (classifyCta mede a frase final).
const COM_TEMA: Array<(t: string) => string> = [
  (t) => `Você usaria ${t} no seu dia a dia: sim ou não?`,
  (t) => `De 0 a 10, quanto ${t} muda o teu trabalho?`,
  (t) => `${t}: você já testou ou ainda não?`,
  (t) => `Você pagaria por ${t}: sim ou não?`,
];

const SEM_TEMA: string[] = [
  "Você usaria isso no seu dia a dia: sim ou não?",
  "De 0 a 10, quanto isso muda o teu trabalho?",
  "Você já testou algo assim ou ainda não?",
  "Você pagaria por isso: sim ou não?",
];

/**
 * PURA — M-227: o texto do primeiro comentário, ou null quando não cabe.
 *
 * null quando a legenda JÁ fecha com pergunta fechada: repetir a mesma ação
 * no comentário é empilhar CTA (M-125) e soa robô. Nos demais fechos (sem
 * CTA, salvar, seguir, pergunta aberta) o comentário oferece a ação de menor
 * atrito que faltava.
 */
export function buildFirstComment(caption: string | null): string | null {
  const texto = (caption ?? "").trim();
  if (!texto) return null;
  if (classifyCta(texto) === "closed_question") return null;
  const tema = extractTopicName(texto);
  const h = hashEstavel(texto);
  return tema ? COM_TEMA[h % COM_TEMA.length](tema) : SEM_TEMA[h % SEM_TEMA.length];
}

/** Cria um comentário de nível superior na mídia. Lança em erro da API. */
export async function postMediaComment(
  mediaId: string,
  message: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const res = await fetchImpl(`${META_GRAPH_BASE}/${mediaId}/comments`, {
    method: "POST",
    body: new URLSearchParams({ message, access_token: accessToken }),
    // Timeout duro (padrão da casa — M-219): o publish não pode pendurar aqui.
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as {
    id?: string;
    error?: { code?: number; message?: string };
  };
  if (!res.ok || data.error || !data.id) {
    throw new Error(
      `comentário falhou [${data.error?.code ?? res.status}]: ${data.error?.message ?? res.statusText}`
    );
  }
  return data.id;
}

export type FirstCommentResult =
  | { status: "disabled" }
  | { status: "skipped"; reason: string }
  | { status: "posted"; commentId: string; message: string }
  | { status: "failed"; error: string };

/**
 * M-227 — orquestra o primeiro comentário. NUNCA lança (best-effort): o
 * chamador só loga o resultado. Com a flag OFF não toca a rede.
 */
export async function maybePostFirstComment(input: {
  mediaId: string | null;
  caption: string | null;
  accessToken: string | null;
  fetchImpl?: typeof fetch;
}): Promise<FirstCommentResult> {
  if (!firstCommentEnabled()) return { status: "disabled" };
  if (!input.mediaId) return { status: "skipped", reason: "sem id da mídia" };
  if (!input.accessToken) return { status: "skipped", reason: "sem token da Meta" };
  const message = buildFirstComment(input.caption);
  if (!message) {
    return { status: "skipped", reason: "legenda já fecha com pergunta fechada" };
  }
  try {
    const commentId = await postMediaComment(
      input.mediaId,
      message,
      input.accessToken,
      input.fetchImpl
    );
    return { status: "posted", commentId, message };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
