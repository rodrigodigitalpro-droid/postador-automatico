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

interface PixabayVideoHit {
  id?: number;
  duration?: number;
  videos?: {
    large?: PixabayVideoVariant;
    medium?: PixabayVideoVariant;
    small?: PixabayVideoVariant;
    tiny?: PixabayVideoVariant;
  };
}

/** Limite de download por clipe (proteção de memória/tempo da task). */
const MAX_CLIP_BYTES = 40 * 1024 * 1024;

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

    // M-39: exclui clipes usados na janela de 45 dias; pool esgotado → todos.
    const used = await getRecentlyUsed("pixabay-video");
    const fresh = usable.filter(
      (h) => h.id == null || !used.has(String(h.id))
    );
    const pool = fresh.length > 0 ? fresh : usable;

    // RELEVÂNCIA (M-75, igual ao M-71 do image-fetcher): o Pixabay já devolve por
    // order=popular, então os PRIMEIROS são os mais relevantes à query. Pegar
    // qualquer um dos 80 (aleatório no pool inteiro) trazia clipe fora do tema.
    // Restringe ao TOPO do pool + jitter pequeno: relevante por cena E variado. A
    // memória anti-repetição (M-39, filtro fresh acima) cuida da variedade entre dias.
    const TOP = Math.min(pool.length, 24);
    const jitter = Math.floor(Math.random() * Math.min(TOP, 6));
    const hit = pool[((opts.index ?? 0) + jitter) % TOP];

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
