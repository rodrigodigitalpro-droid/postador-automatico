/**
 * image-fetcher.ts — Busca uma FOTO de fundo premium royalty-free do Pixabay
 * para compor os slides do carrossel (foto + overlay escuro + tipografia).
 *
 * Por quê: carrossel só com gradiente fica "simples e sem imagens". Uma foto
 * editorial de fundo (com overlay) entrega o visual de agência premium.
 *
 * Contrato: retorna um Buffer da imagem (JPEG/PNG) ou `null` em QUALQUER falha
 * (sem chave, rede, sem resultados). NUNCA lança — o renderizador cai
 * graciosamente para o gradiente Pillow.
 *
 * Variedade: cada slide recebe uma foto DIFERENTE do conjunto de resultados,
 * selecionada de forma determinística por `index` (resolve o "fundo fixo").
 */

import { resolveNicheProfile } from "../niches/niche-profile.js";
import { getRecentlyUsed, recordUsage } from "./media-usage.js";
import {
  hasDeniedTag,
  rankByRelevance,
  relevanceScore,
  strongScore,
} from "./image-relevance.js";

// Pixabay bloqueia User-Agents de bots (ex.: "node", "Python-urllib") com 403.
// Enviar um UA de navegador real garante acesso à API e ao CDN de imagens.
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * Resolve a query visual a partir do nicho. Delegada ao perfil único de
 * nicho (M-16). Exportada para teste unitário sem rede.
 */
export function photoQueryForNiche(niche: string): string {
  return resolveNicheProfile(niche).photoQuery;
}

interface PixabayHit {
  id?: number;
  largeImageURL?: string;
  webformatURL?: string;
  imageURL?: string;
  /**
   * M-105 — CSV de tags do Pixabay (ex.: "office, laptop, work"). A API JÁ
   * devolve este campo; a busca de imagem ÚNICA só não o extraía. Usado pela
   * variante RANKEADA (fetchPixabayPhotoRanked) para denylist + relevância.
   */
  tags?: string;
}

/**
 * Busca uma foto premium do Pixabay para o nicho.
 *
 * @param niche  nicho do cliente (fallback da query visual)
 * @param opts.index   índice (ex.: nº do slide) para escolher fotos DIFERENTES
 *                     entre os resultados — garante variedade visual.
 * @param opts.orientation "vertical" | "horizontal" | "all" (default "all")
 * @param opts.query   M-45 — query do TEMA do post (vinda da IA). Quando
 *                     presente, busca por ela em vez do nicho — assim a foto
 *                     conversa com o conteúdo em vez de ser genérica do nicho.
 * @returns Buffer da imagem ou null (fallback gracioso).
 */
export async function fetchPixabayPhoto(
  niche: string,
  opts: {
    index?: number;
    orientation?: "vertical" | "horizontal" | "all";
    query?: string;
  } = {}
): Promise<Buffer | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) {
    console.warn(
      "[image-fetcher] PIXABAY_API_KEY ausente — slides usarão gradiente"
    );
    return null;
  }

  // M-45 — o tema do post (query da IA) tem prioridade; sem ele, cai para a
  // query fixa do nicho (comportamento anterior).
  const query = opts.query?.trim() || photoQueryForNiche(niche);
  const orientation = opts.orientation ?? "all";
  // M-39: pool FUNDO (80 populares) + memória anti-repetição → o perfil não
  // recicla as mesmas fotos semana após semana.
  const url =
    `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}` +
    `&q=${encodeURIComponent(query)}` +
    `&image_type=photo&orientation=${orientation}` +
    `&safesearch=true&order=popular&min_width=1280&per_page=80`;

  try {
    // Timeout (M-11): sem ele, rede lenta segura a task até o maxDuration.
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[image-fetcher] Pixabay respondeu ${res.status}`);
      return null;
    }

    const data = (await res.json()) as { hits?: PixabayHit[] };
    const hits = data.hits ?? [];
    if (hits.length === 0) {
      console.warn(`[image-fetcher] sem fotos para "${query}"`);
      return null;
    }

    // M-39: exclui fotos usadas na janela de 45 dias. Se TUDO já foi usado
    // (pool esgotado), cai para o pool completo (repetir > não publicar).
    const used = await getRecentlyUsed("pixabay-photo");
    const fresh = hits.filter((h) => h.id == null || !used.has(String(h.id)));
    const pool = fresh.length > 0 ? fresh : hits;

    // RELEVÂNCIA (M-71): os PRIMEIROS resultados são os mais populares/relevantes
    // pra query; pegar qualquer um dos 80 (random no pool INTEIRO) era o que
    // deixava entrar foto fora do tema — ex.: o animal lá na posição ~70. Agora
    // restringe ao TOPO do pool e varia por slide + um jitter pequeno: relevante
    // E variado. A memória anti-repetição (M-39) já garante variedade entre dias.
    const TOP = Math.min(pool.length, 24);
    const jitter = Math.floor(Math.random() * Math.min(TOP, 6));
    const idx = ((opts.index ?? 0) + jitter) % TOP;
    const hit = pool[idx];
    const photoUrl = hit.largeImageURL || hit.webformatURL || hit.imageURL;
    if (!photoUrl) {
      console.warn("[image-fetcher] hit sem URL de imagem utilizável");
      return null;
    }

    const imgRes = await fetch(photoUrl, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!imgRes.ok) {
      console.warn(`[image-fetcher] download da foto falhou: ${imgRes.status}`);
      return null;
    }

    // M-39: registra o uso (no-op em falha — nunca bloqueia a geração).
    if (hit.id != null) {
      await recordUsage("pixabay-photo", String(hit.id), niche);
    }

    return Buffer.from(await imgRes.arrayBuffer());
  } catch (err) {
    console.warn(
      `[image-fetcher] erro ao buscar foto: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

/**
 * M-105 — variante RANKEADA da busca Pixabay para os slides de CONTEÚDO do
 * carrossel. Diferente da fetchPixabayPhoto (imagem única, que ordena só por
 * popularidade), esta aplica a mesma defesa do b-roll (M-79) para NÃO repetir o
 * erro do M-98 ("mesa pra geladeira"):
 *   1. DENYLIST dura (hasDeniedTag) — remove animal/natureza/paisagem;
 *   2. RANKING por relevância (rankByRelevance) — palavras compartilhadas
 *      entre a query DO SLIDE e as tags do hit sobem ao topo;
 *   3. PISO de score (minScore) — se nem o topo do pool casa com a query, a
 *      fonte DESISTE (retorna null) → o carrossel cai no gradiente da marca, que
 *      é coerente por ser identidade, em vez de uma foto errada.
 *
 * NUNCA lança (try/catch → null). Sem PIXABAY_API_KEY → null. Anti-repetição via
 * a mesma memória "pixabay-photo" (M-39). A busca de imagem ÚNICA
 * (fetchPixabayPhoto) fica INTOCADA — este é um caminho separado.
 *
 * @param query   query do SLIDE (o que aquele slide de conteúdo mostra).
 * @param opts.orientation "vertical" | "horizontal" | "all" (default "vertical").
 * @param opts.index   índice p/ variar a foto entre slides (dentro do topo).
 * @param opts.minScore piso de relevância (default 1) — topo abaixo disso → null.
 * @returns Buffer da imagem ou null (fallback gracioso → próxima fonte/gradiente).
 */
export async function fetchPixabayPhotoRanked(
  query: string,
  opts: {
    orientation?: "vertical" | "horizontal" | "all";
    index?: number;
    minScore?: number;
  } = {}
): Promise<Buffer | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) {
    console.warn(
      "[image-fetcher] PIXABAY_API_KEY ausente — sem stock Pixabay no carrossel"
    );
    return null;
  }

  const q = (query ?? "").trim();
  if (!q) return null;
  const orientation = opts.orientation ?? "vertical";
  const minScore = opts.minScore ?? 1;
  // Mesma URL da fetchPixabayPhoto: pool fundo (80 populares) + memória M-39.
  const url =
    `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}` +
    `&q=${encodeURIComponent(q)}` +
    `&image_type=photo&orientation=${orientation}` +
    `&safesearch=true&order=popular&min_width=1280&per_page=80`;

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[image-fetcher] Pixabay(ranked) respondeu ${res.status}`);
      return null;
    }

    const data = (await res.json()) as { hits?: PixabayHit[] };
    const hits = data.hits ?? [];
    if (hits.length === 0) return null;

    // (1) DENYLIST — mata animal/natureza/paisagem antes de qualquer coisa.
    const safe = hits.filter((h) => !hasDeniedTag(h.tags));
    if (safe.length === 0) return null;

    // Anti-repetição (M-39): prefere hits frescos; pool esgotado → todos.
    const used = await getRecentlyUsed("pixabay-photo");
    const fresh = safe.filter((h) => h.id == null || !used.has(String(h.id)));
    const pool = fresh.length > 0 ? fresh : safe;

    // (2) RANKING por relevância à query do slide.
    const ranked = rankByRelevance(pool, q);

    // (3) PISO — se nem o topo do pool casa, desiste (melhor gradiente que foto
    //     errada). Este é o coração da defesa contra o M-98.
    // M-106 #1 — piso DUPLO: score total >= minScore E ao menos 1 palavra FORTE
    // (não-genérica) casada. "technology" sozinha deixou passar foto de jogo e
    // ônibus da NASA; palavra-curinga não sustenta mais o piso (strongScore).
    const meetsFloor = (tags: string | undefined) =>
      relevanceScore(tags, q) >= minScore && strongScore(tags, q) >= 1;
    const topScore = relevanceScore(ranked[0]?.tags, q);
    if (!meetsFloor(ranked[0]?.tags)) {
      console.warn(
        `[image-fetcher] Pixabay(ranked) topo reprovado no piso (score/strong) para "${q}" — pulando (gradiente)`
      );
      return null;
    }

    // Varia por index só ENTRE os que empatam no topo (mesmo topScore) E passam
    // o piso; se o índice sorteado cair num item fraco, volta pro [0] (o jitter
    // nunca deve trazer um item fraco só por variedade).
    const topTie = ranked.filter(
      (h) => relevanceScore(h.tags, q) === topScore && meetsFloor(h.tags)
    );
    const jitter = Math.floor(Math.random() * Math.min(topTie.length, 6));
    const picked = topTie[((opts.index ?? 0) + jitter) % topTie.length];
    const hit = picked && meetsFloor(picked.tags) ? picked : ranked[0];

    const photoUrl = hit.largeImageURL || hit.webformatURL || hit.imageURL;
    if (!photoUrl) return null;

    const imgRes = await fetch(photoUrl, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!imgRes.ok) {
      console.warn(
        `[image-fetcher] Pixabay(ranked) download falhou: ${imgRes.status}`
      );
      return null;
    }

    if (hit.id != null) {
      await recordUsage("pixabay-photo", String(hit.id));
    }
    return Buffer.from(await imgRes.arrayBuffer());
  } catch (err) {
    console.warn(
      `[image-fetcher] Pixabay(ranked) erro: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
