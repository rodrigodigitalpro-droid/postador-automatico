// src/media/broll-fetcher.ts
//
// B-ROLL (M-01 em docs/MELHORIAS.md): busca CLIPES DE VÍDEO royalty-free do
// Pixabay para servir de cenas reais nos reels — substitui o slideshow de
// imagens estáticas por filmagens do nicho (o salto visual "agência").
//
// Contrato espelha o image-fetcher: retorna Buffer do MP4 ou `null` em
// QUALQUER falha (sem chave, rede, sem resultados) — o chamador cai
// graciosamente para o slideshow. Variedade por `index` (1 clipe diferente
// por segmento de narração).

import { resolveNicheProfile } from "../niches/niche-profile.js";
import { getRecentlyUsed, recordUsage } from "./media-usage.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

interface PixabayVideoVariant {
  url?: string;
  width?: number;
  height?: number;
  size?: number;
}

export interface PixabayVideoHit {
  id?: number;
  duration?: number;
  /** CSV de tags do Pixabay (ex.: "bird, nature, wildlife") — usado p/ denylist. */
  tags?: string;
  videos?: {
    large?: PixabayVideoVariant;
    medium?: PixabayVideoVariant;
    small?: PixabayVideoVariant;
    tiny?: PixabayVideoVariant;
  };
}

/** Limite de download por clipe (proteção de memória/tempo da task). */
const MAX_CLIP_BYTES = 40 * 1024 * 1024;

// M-79 — DENYLIST DURA do b-roll (prioridade do fundador: NUNCA animal, natureza
// ou paisagem num reel de tema técnico). A regra "no animals/nature" já existia
// no PROMPT da IA (build-prompt.ts), mas não era FORÇADA no fetch — quando a IA
// dava uma query fraca ou caía no fallback de nicho, o Pixabay devolvia pássaro/
// rio/montanha. Aqui casamos contra as `tags` do hit; melhor cair pro still do
// que mostrar um pássaro. Palavra inteira, sem acento.
const BROLL_DENY = [
  "animal", "animals", "bird", "birds", "wildlife", "cat", "cats", "dog",
  "dogs", "puppy", "kitten", "horse", "insect", "butterfly", "bee", "fish",
  "duck", "deer", "wolf", "lion", "tiger", "elephant", "pet", "pets",
  "nature", "forest", "jungle", "mountain", "mountains", "hill", "hills",
  "river", "lake", "ocean", "sea", "beach", "waterfall", "wave", "waves",
  "sunset", "sunrise", "sky", "clouds", "landscape", "scenery", "camping",
  "hiking", "flower", "flowers", "plant", "plants", "tree", "trees", "leaf",
  "leaves", "grass", "wild", "safari", "garden", "meadow", "field",
  // M-106 #1 — clichês visuais de IA (espelha STOCK_DENY em image-relevance.ts;
  // os dois mudam JUNTOS): matrix/binário/robô humanoide/cérebro entravam pelo
  // stock apesar de o prompt proibi-los. "android" fica fora (celular legítimo).
  "robot", "robots", "cyborg", "humanoid", "brain", "matrix", "binary",
  "hologram",
  // M-122 — logo/marca de terceiro como visual (espelha STOCK_DENY; caso real:
  // logo gigante do WordPress numa capa sobre ferramentas de IA). Mídia cujo
  // ASSUNTO é um logo alheio nunca é o visual certo — e estampa marca de
  // terceiro no post.
  "logo", "logos", "trademark", "emblem", "wordpress", "woocommerce",
  "facebook", "twitter", "signage",
];

/** Alguma tag do clipe bate na denylist? (palavra inteira, minúsculo). */
export function hasDeniedTag(tags: string | undefined): boolean {
  const t = (tags ?? "").toLowerCase();
  return BROLL_DENY.some((bad) => new RegExp(`\\b${bad}\\b`).test(t));
}

/** Palavras de conteúdo (>3 letras) de um texto, em minúsculo. PURA. */
function contentWords(s: string): string[] {
  return (s.toLowerCase().match(/[a-z]{4,}/g) ?? []) as string[];
}

/**
 * M-79 — rankeia o pool por RELEVÂNCIA à query da cena: nº de palavras de
 * conteúdo compartilhadas entre a query (o que a IA quer mostrar) e as tags do
 * clipe. Mais casamentos → mais no topo. Sem query → mantém a ordem (popular).
 * Estável (não embaralha empates). PURA.
 */
export function rankByRelevance(
  pool: PixabayVideoHit[],
  query: string | undefined
): PixabayVideoHit[] {
  const qWords = contentWords(query ?? "");
  if (qWords.length === 0) return pool;
  return pool
    .map((h, i) => {
      const tagWords = new Set(contentWords(h.tags ?? ""));
      const score = qWords.reduce((n, w) => n + (tagWords.has(w) ? 1 : 0), 0);
      return { h, score, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((s) => s.h);
}

/**
 * M-127 #fallback-por-cena — variação SIMPLIFICADA da query da cena: as 2
 * palavras de conteúdo mais LONGAS (proxy grátis de especificidade), na ordem
 * original. Queries da IA às vezes são específicas demais pro acervo do
 * Pixabay ("dashboard de agendamento de posts com IA" → 0 hits); reduzir às 2
 * palavras principais recupera o pool sem pular direto pro genérico do tema.
 * Palavra de conteúdo = token com ≥4 letras (unicode, aceita acento — diferente
 * do contentWords do ranking, que é ASCII de tags do Pixabay). PURA.
 * Sem nenhuma palavra de conteúdo → "" (o chamador descarta o nível).
 */
export function simplifyBrollQuery(query: string | undefined): string {
  const tokens = (query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((t) => t.length >= 4);
  if (tokens.length === 0) return "";
  // 2 mais longas, preservando a ordem em que aparecem na query.
  const top = [...tokens]
    .map((t, i) => ({ t, i }))
    .sort((a, b) => b.t.length - a.t.length || a.i - b.i)
    .slice(0, 2)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.t);
  return top.join(" ");
}

/**
 * M-127 #fallback-por-cena — CADEIA de queries de b-roll de uma cena, na ordem
 * de tentativa: query da cena → variação simplificada (2 palavras principais)
 * → query do tema do post. Deduplicada (case-insensitive) e sem vazios; cadeia
 * vazia = sem query nenhuma (o fetch cai na query do nicho). PURA.
 */
export function buildBrollQueryCascade(
  sceneQuery: string | undefined,
  themeQuery: string | undefined
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (q: string | undefined) => {
    const t = (q ?? "").trim();
    if (!t || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    out.push(t);
  };
  push(sceneQuery);
  push(simplifyBrollQuery(sceneQuery));
  push(themeQuery);
  return out;
}

/**
 * M-127 #fallback-por-cena — busca um clipe tentando as queries NA ORDEM da
 * cadeia (buildBrollQueryCascade); a 1ª que devolver clipe vence (short-
 * circuit). Cadeia vazia → 1 tentativa sem query (fetchBrollClip cai na query
 * do nicho — comportamento M-75 preservado). REUSA o fetchBrollClip (denylist,
 * relevância, anti-repetição — nada duplicado); `fetcher` é injetável só pra
 * teste determinístico. Nunca lança — null se todos os níveis falharem.
 */
export async function fetchBrollClipCascade(
  niche: string,
  opts: { index?: number; minDurationSec?: number; queries?: string[] } = {},
  fetcher: typeof fetchBrollClip = fetchBrollClip
): Promise<Buffer | null> {
  const queries = (opts.queries ?? []).map((q) => q.trim()).filter(Boolean);
  const attempts: (string | undefined)[] =
    queries.length > 0 ? queries : [undefined];
  for (const query of attempts) {
    const clip = await fetcher(niche, {
      index: opts.index,
      minDurationSec: opts.minDurationSec,
      query,
    });
    if (clip) return clip;
  }
  return null;
}

/**
 * Busca um clipe de b-roll para o nicho.
 *
 * @param niche nicho do cliente (query vinda do perfil único — M-16)
 * @param opts.index índice do segmento → clipe DIFERENTE por cena
 * @param opts.minDurationSec duração mínima desejada do clipe (default 4s)
 * @param opts.query M-75 — query do TEMA DA CENA (vinda da IA). Quando presente,
 *   busca por ela (clipe relevante ao que está sendo dito); sem ela, cai para a
 *   query genérica do nicho (comportamento anterior).
 * @returns Buffer MP4 ou null (fallback gracioso para slideshow).
 */
export async function fetchBrollClip(
  niche: string,
  opts: { index?: number; minDurationSec?: number; query?: string } = {}
): Promise<Buffer | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) {
    console.warn("[broll-fetcher] PIXABAY_API_KEY ausente — sem b-roll");
    return null;
  }

  // M-75 — o tema da CENA (query da IA) tem prioridade; sem ele, cai para a
  // query fixa do nicho (espelha o M-45 do image-fetcher).
  const query = opts.query?.trim() || resolveNicheProfile(niche).videoQuery;
  const minDur = opts.minDurationSec ?? 4;
  // M-39: pool fundo (80) + memória anti-repetição (cenas não reciclam).
  const url =
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}` +
    `&q=${encodeURIComponent(query)}` +
    `&safesearch=true&order=popular&per_page=80`;

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[broll-fetcher] Pixabay respondeu ${res.status}`);
      return null;
    }

    const data = (await res.json()) as { hits?: PixabayVideoHit[] };
    // Clipes longos o bastante para cobrir um segmento de narração.
    const usable = (data.hits ?? []).filter(
      (h) => (h.duration ?? 0) >= minDur && h.videos
    );
    if (usable.length === 0) {
      console.warn(`[broll-fetcher] sem clipes para "${query}"`);
      return null;
    }

    // M-79: DENYLIST DURA — rejeita clipe cujas tags indicam animal/natureza/
    // paisagem. Prioridade absoluta do fundador ("animal nunca"). Se sobrar nada,
    // retorna null → o reel cai pro still/slideshow (melhor que um pássaro).
    const safe = usable.filter((h) => !hasDeniedTag(h.tags));
    if (safe.length === 0) {
      console.warn(
        `[broll-fetcher] todos os clipes de "${query}" caíram na denylist (animal/natureza) — sem b-roll`
      );
      return null;
    }

    // M-39: exclui clipes usados na janela de 45 dias; pool esgotado → todos.
    const used = await getRecentlyUsed("pixabay-video");
    const fresh = safe.filter((h) => h.id == null || !used.has(String(h.id)));
    const pool = fresh.length > 0 ? fresh : safe;

    // M-79: RELEVÂNCIA — rankeia o pool por palavras compartilhadas entre a query
    // da CENA e as tags do clipe (mata o off-topic genérico: "pessoa no laptop"
    // não vira acampamento). Depois restringe ao TOPO + jitter pequeno (relevante
    // por cena E variado). A memória anti-repetição (M-39) cuida da variedade entre
    // dias. Sem query da IA, mantém a ordem popular do Pixabay (comportamento anterior).
    const ranked = rankByRelevance(pool, opts.query);
    const TOP = Math.min(ranked.length, 24);
    const jitter = Math.floor(Math.random() * Math.min(TOP, 6));
    const hit = ranked[((opts.index ?? 0) + jitter) % TOP];

    // "medium" equilibra qualidade (≈1080p) e tamanho; cai para vizinhos.
    const variant =
      hit.videos?.medium ?? hit.videos?.small ?? hit.videos?.large ?? hit.videos?.tiny;
    if (!variant?.url) {
      console.warn("[broll-fetcher] hit sem URL de vídeo utilizável");
      return null;
    }
    if ((variant.size ?? 0) > MAX_CLIP_BYTES) {
      console.warn("[broll-fetcher] clipe acima do limite de tamanho — pulando");
      return null;
    }

    const clipRes = await fetch(variant.url, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(45_000),
    });
    if (!clipRes.ok) {
      console.warn(`[broll-fetcher] download do clipe falhou: ${clipRes.status}`);
      return null;
    }

    const buf = Buffer.from(await clipRes.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_CLIP_BYTES) {
      console.warn("[broll-fetcher] clipe vazio ou acima do limite");
      return null;
    }

    // M-39: registra o uso (no-op em falha — nunca bloqueia a geração).
    if (hit.id != null) {
      await recordUsage("pixabay-video", String(hit.id), niche);
    }
    return buf;
  } catch (err) {
    console.warn(
      `[broll-fetcher] erro ao buscar clipe: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
