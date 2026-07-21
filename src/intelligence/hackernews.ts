// src/intelligence/hackernews.ts
//
// M-168 — MANCHETES DE IA DO HACKER NEWS pro market-intel.
//
// PORQUÊ: o brief diário (M-77) depende do Google Search grounding do Gemini
// — que já falhou por memória de treino (incidente M-118) e some quando a
// quota estoura. A API oficial do Hacker News (Firebase, mantida pelo Y
// Combinator) é GRÁTIS, SEM CHAVE e sem limite documentado — e a front page
// é viralidade tech validada por votos REAIS. As manchetes de IA com score
// alto entram no prompt do brief como FATOS CONFIRMADOS com URL verdadeira:
// o modelo ganha matéria-prima verificável mesmo sem grounding (URLs de
// manchete confirmada são as ÚNICAS permitidas no caminho sem busca — a
// checagem é determinística, nunca confiança no modelo).
//
// Robustez (regra da casa): qualquer falha → lista vazia (o brief segue como
// hoje). Nunca lança.
import { envInt } from "../config/env.js";

const HN_BASE = "https://hacker-news.firebaseio.com/v0";

/** Uma manchete confirmada da front page. */
export interface HNHeadline {
  title: string;
  /** URL do artigo (null em Ask HN/posts internos — ainda úteis como fato). */
  url: string | null;
  /** Upvotes no momento da coleta (sinal de viralidade tech real). */
  score: number;
  /** Link da discussão no HN (fallback de fonte quando url é null). */
  hnUrl: string;
}

/** Shape mínimo de um item do HN (só o que usamos). */
export interface HNItemLike {
  id?: number;
  title?: string;
  url?: string;
  score?: number;
  type?: string;
}

/** O título é sobre IA? Palavra inteira pros termos curtos ("ai" não pode
 * casar "air"/"said"); nomes compostos entram literais. PURA. */
const AI_TITLE_RE =
  /\b(ai|a\.i\.|llms?|gpt-?\d*|chatgpt|claude|gemini|openai|anthropic|deepmind|copilot|midjourney|sora|grok|mistral|llama|qwen|deepseek|kimi|agentic|neural net\w*|machine learning|deep learning|hugging ?face|stable diffusion|diffusion model|text[- ]to[- ](?:image|video)|transformers?|open[- ]weights?|foundation model)\b/i;

export function isAIHeadline(title: string): boolean {
  return AI_TITLE_RE.test(title || "");
}

/** Marcador de artigo VELHO repostado — "(2023)" no título é convenção do HN
 * pra conteúdo antigo. Manchete velha alimentando o brief recriaria o
 * incidente M-118 (pauta de memória), então cai aqui. PURA. */
export function looksOldRepost(title: string, currentYear: number): boolean {
  const m = (title || "").match(/\((19|20)(\d{2})\)/);
  if (!m) return false;
  return Number(`${m[1]}${m[2]}`) < currentYear;
}

/**
 * Filtra os itens crus do HN pras manchetes de IA utilizáveis: tem título,
 * é story, score >= minScore, título de IA, não é repost velho. Ordena por
 * score (desc) e corta em max. PURA e testável.
 */
export function filterAIHeadlines(
  items: HNItemLike[],
  opts: { minScore: number; max: number; currentYear: number }
): HNHeadline[] {
  const out: HNHeadline[] = [];
  for (const it of items) {
    if (!it?.id || !it.title) continue;
    if (it.type && it.type !== "story") continue;
    const score = typeof it.score === "number" ? it.score : 0;
    if (score < opts.minScore) continue;
    if (!isAIHeadline(it.title)) continue;
    if (looksOldRepost(it.title, opts.currentYear)) continue;
    out.push({
      title: it.title.trim(),
      url: it.url?.trim() || null,
      score,
      hnUrl: `https://news.ycombinator.com/item?id=${it.id}`,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, opts.max);
}

/**
 * Busca as manchetes de IA da front page do HN. Varre os primeiros `scan`
 * ids de topstories (lotes de 20 em paralelo — a API é 1 item por chamada),
 * filtra e devolve o top `max` por score. Falha em item individual é pulada;
 * falha geral → []. Nunca lança.
 */
export async function fetchHackerNewsAIHeadlines(
  opts: {
    minScore?: number;
    max?: number;
    scan?: number;
    currentYear?: number;
  } = {}
): Promise<HNHeadline[]> {
  const minScore = opts.minScore ?? envInt("HN_MIN_SCORE", 150);
  const max = opts.max ?? 5;
  const scan = opts.scan ?? 80;
  const currentYear = opts.currentYear ?? new Date().getUTCFullYear();
  try {
    const res = await fetch(`${HN_BASE}/topstories.json`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return [];
    const ids = ((await res.json()) as number[]).slice(0, scan);

    const items: HNItemLike[] = [];
    for (let i = 0; i < ids.length; i += 20) {
      const batch = await Promise.all(
        ids.slice(i, i + 20).map(async (id) => {
          try {
            const r = await fetch(`${HN_BASE}/item/${id}.json`, {
              signal: AbortSignal.timeout(10_000),
            });
            if (!r.ok) return null;
            return (await r.json()) as HNItemLike;
          } catch {
            return null; // item individual fora → pulado
          }
        })
      );
      items.push(...batch.filter((x): x is HNItemLike => Boolean(x)));
    }
    return filterAIHeadlines(items, { minScore, max, currentYear });
  } catch (err) {
    console.warn(
      `[hackernews] fetch falhou (${
        err instanceof Error ? err.message : String(err)
      }) — brief segue sem manchetes confirmadas`
    );
    return [];
  }
}
