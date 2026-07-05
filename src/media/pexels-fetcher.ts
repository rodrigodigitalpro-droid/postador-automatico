// src/media/pexels-fetcher.ts
//
// M-105 — FOTO de stock do PEXELS para os slides de conteúdo do carrossel.
//
// Espelha o contrato da variante rankeada do Pixabay (fetchPixabayPhotoRanked):
// mesma defesa contra foto incoerente do M-98 (denylist + ranking + PISO de
// score). O Pexels é a 1ª fonte grátis tentada (mais fotos "editoriais" de gente
// trabalhando); Pixabay é o fallback. Cada foto do Pexels traz um `alt` (texto
// descritivo em inglês) que usamos no lugar das "tags" do Pixabay.
//
// Contrato: Buffer da imagem ou null em QUALQUER falha (sem chave, rede, sem
// resultados, topo abaixo do piso). NUNCA lança — o chamador cai para a próxima
// fonte e, por fim, para o gradiente da marca.

import { getRecentlyUsed, recordUsage } from "./media-usage.js";
import {
  hasDeniedTag,
  rankByRelevance,
  relevanceScore,
  strongScore,
} from "./image-relevance.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * AUD-F9 — fetch com 1 RETRY em falha TRANSIENTE de rede (timeout/DNS/conexão).
 *
 * PORQUÊ: o Pexels é a 1ª fonte grátis; um timeout pontual (rede lenta do worker,
 * hiccup do CDN) derrubava a foto do slide inteiro pro fallback à toa. Um retry
 * curto (backoff 1-2s) recupera esses casos sem custo real.
 *
 * NÃO retenta em resposta HTTP (mesmo 4xx/5xx): um `fetch` que RESOLVE já falou
 * "de forma determinística" (chave inválida, rate limit, 404) — retentar não
 * ajuda e só gasta tempo/cota. O retry cobre APENAS o `fetch` que REJEITA
 * (AbortError de timeout, erro de rede) — daí retornarmos a Response direto e
 * deixarmos o chamador decidir sobre `res.ok`.
 *
 * NUNCA lança: esgotou o retry → propaga o último erro pro try/catch externo,
 * que já garante o contrato Buffer|null.
 */
async function fetchWithNetworkRetry(
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    // Backoff aleatório 1-2s antes da única retentativa.
    await new Promise((r) => setTimeout(r, 1000 + Math.floor(Math.random() * 1000)));
    console.warn(
      `[pexels-fetcher] falha de rede (${
        err instanceof Error ? err.message.slice(0, 80) : String(err)
      }) — 1 retry`
    );
    return await fetch(url, init);
  }
}

interface PexelsPhoto {
  id?: number;
  /** Texto descritivo da foto (ex.: "Person coding on a laptop at night"). */
  alt?: string;
  /** URL da página no Pexels — o slug traz palavras-chave extras p/ o ranking. */
  url?: string;
  src?: {
    large2x?: string;
    large?: string;
    medium?: string;
    original?: string;
  };
}

/**
 * Sinal de relevância do Pexels: o `alt` é curto (poucas palavras); o SLUG da
 * URL ("...photo/modern-data-center-server-room-12345/") traz palavras-chave que
 * reforçam o ranking/denylist. Junta os dois — sem isso, foto boa do Pexels
 * pontua baixo e cai pro Pixabay à toa (achado do review M-105).
 */
function pexelsSignal(p: PexelsPhoto): string {
  const slug = (p.url ?? "")
    .replace(/^https?:\/\/[^/]+\/photo\//i, "")
    .replace(/-?\d+\/?$/, "")
    .replace(/[-/]+/g, " ");
  return `${p.alt ?? ""} ${slug}`.trim();
}

/**
 * M-105 — busca uma FOTO do Pexels casada com a query do SLIDE.
 *
 * Pipeline (idêntica à do Pixabay rankeado, para o mesmo nível de defesa):
 *   1. DENYLIST dura sobre `alt` (hasDeniedTag) — animal/natureza/paisagem fora;
 *   2. RANKING por relevância query↔alt (rankByRelevance);
 *   3. PISO de score (minScore) — topo abaixo disso → null (gradiente > foto errada);
 *   4. anti-repetição (M-39) por id no provider "pexels-photo".
 *
 * @param query   query do SLIDE de conteúdo.
 * @param opts.orientation "portrait" | "landscape" | "square" (default "portrait").
 * @param opts.index   índice p/ variar a foto entre slides (dentro do topo).
 * @param opts.minScore piso de relevância (default 1).
 * @returns Buffer da imagem ou null (fallback gracioso → Pixabay/gradiente).
 */
export async function fetchPexelsPhoto(
  query: string,
  opts: {
    orientation?: "portrait" | "landscape" | "square";
    index?: number;
    minScore?: number;
  } = {}
): Promise<Buffer | null> {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) {
    console.warn(
      "[pexels-fetcher] PEXELS_API_KEY ausente — caindo para Pixabay/gradiente"
    );
    return null;
  }

  const q = (query ?? "").trim();
  if (!q) return null;
  const orientation = opts.orientation ?? "portrait";
  const minScore = opts.minScore ?? 1;
  const url =
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}` +
    `&per_page=80&orientation=${orientation}`;

  try {
    const res = await fetchWithNetworkRetry(url, {
      headers: { Authorization: apiKey, "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[pexels-fetcher] Pexels respondeu ${res.status}`);
      return null;
    }

    const data = (await res.json()) as { photos?: PexelsPhoto[] };
    const photos = data.photos ?? [];
    if (photos.length === 0) return null;

    // Mapeia para o shape { tags } que a pipeline de relevância espera — alt +
    // slug da URL fazem o papel das tags do Pixabay (sinal mais rico).
    const pool0 = photos.map((p) => ({ tags: pexelsSignal(p), photo: p }));

    // (1) DENYLIST sobre o alt.
    const safe = pool0.filter((it) => !hasDeniedTag(it.tags));
    if (safe.length === 0) return null;

    // Anti-repetição (M-39): prefere fotos frescas; pool esgotado → todas.
    const used = await getRecentlyUsed("pexels-photo");
    const fresh = safe.filter(
      (it) => it.photo.id == null || !used.has(String(it.photo.id))
    );
    const pool = fresh.length > 0 ? fresh : safe;

    // (2) RANKING por relevância à query do slide.
    const ranked = rankByRelevance(pool, q);

    // (3) PISO — topo não casa → desiste (melhor gradiente que foto errada).
    // M-106 #1 — piso DUPLO: score total >= minScore E ao menos 1 palavra FORTE
    // (não-genérica) casada. "technology" sozinha deixou passar jogo de puzzle e
    // ônibus da NASA; com o strongScore, palavra-curinga não sustenta mais o piso.
    const meetsFloor = (tags: string | undefined) =>
      relevanceScore(tags, q) >= minScore && strongScore(tags, q) >= 1;
    if (!meetsFloor(ranked[0]?.tags)) {
      console.warn(
        `[pexels-fetcher] topo reprovado no piso (score/strong) para "${q}" — pulando (Pixabay/gradiente)`
      );
      return null;
    }
    const topScore = relevanceScore(ranked[0]?.tags, q);

    // Varia entre os que empatam no topo; item fraco → volta pro [0].
    const topTie = ranked.filter(
      (it) => relevanceScore(it.tags, q) === topScore && meetsFloor(it.tags)
    );
    const jitter = Math.floor(Math.random() * Math.min(topTie.length, 6));
    const picked = topTie[((opts.index ?? 0) + jitter) % topTie.length];
    const chosen = picked && meetsFloor(picked.tags) ? picked : ranked[0];
    const photo = chosen.photo;

    const photoUrl = photo.src?.large2x || photo.src?.large || photo.src?.medium;
    if (!photoUrl) return null;

    const imgRes = await fetchWithNetworkRetry(photoUrl, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!imgRes.ok) {
      console.warn(`[pexels-fetcher] download da foto falhou: ${imgRes.status}`);
      return null;
    }

    if (photo.id != null) {
      await recordUsage("pexels-photo", String(photo.id));
    }
    return Buffer.from(await imgRes.arrayBuffer());
  } catch (err) {
    console.warn(
      `[pexels-fetcher] erro ao buscar foto: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
