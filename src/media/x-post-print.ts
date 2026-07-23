// src/media/x-post-print.ts
//
// M-179 — RESOLVEDOR COMPARTILHADO do post do X pro tweet-print.
//
// PORQUÊ (M-179): o radar-first no slot de CARROSSEL (follow-up registrado no
// M-167) precisa saber se um candidato x-text tem 2+ FOTOS REAIS UTILIZÁVEIS
// ANTES de servir o slot — e as fotos NÃO ficam no banco (viral_candidates só
// guarda thumbnailUrl = 1ª foto; ver src/db/schema.ts). A contagem só existe
// re-resolvendo o post no fxtwitter. Este módulo extrai essa resolução (antes
// privada em trigger/assemble-tweet-print.ts) pra que o GATE DE SUPRIMENTO
// (radar-autopilot) e a MONTAGEM (assemble-tweet-print) usem UMA régua anti-SSRF
// só — sem duplicar o parser do fxtwitter nem o allowlist do CDN do X.

/** Dados do post do X necessários pro PRINT (texto + identidade do autor). */
export interface XPostForPrint {
  text: string;
  authorName: string | null;
  authorHandle: string | null;
  avatarUrl: string | null;
  /** M-158 — 1ª FOTO do post (post texto+imagem): embutida no card do print. */
  photoUrl: string | null;
  /**
   * M-172 — TODAS as fotos do post (post + citado, CDN oficial, cap 4).
   * Caso real (21/07): a notícia original tinha 3 imagens e o print publicava
   * só a 1ª — com 2+, o post vira CARROSSEL (card + fotos originais).
   */
  photoUrls: string[];
}

/** M-172 — teto de fotos extras por print (1 card + 4 fotos = 5 slides). */
export const MAX_PRINT_PHOTOS = 4;

/** Só CDN oficial do X (mesma régua anti-SSRF do resolvedor do painel). */
export const TWIMG_RE = /(^|\.)twimg\.com$/i;

/**
 * Re-resolve o post no fxtwitter DIRETO do motor: o candidato guarda o texto
 * truncado em 500 chars e NÃO guarda nome/avatar do autor — o print precisa
 * dos três frescos. Falha → null (o caller cai no title/author do candidato).
 */
export async function fetchXPostForPrint(
  sourceUrl: string
): Promise<XPostForPrint | null> {
  const m = /\/(?:[A-Za-z0-9_]{1,20}|i)\/status(?:es)?\/(\d{6,25})/.exec(
    (() => {
      try {
        return new URL(sourceUrl).pathname;
      } catch {
        return "";
      }
    })()
  );
  if (!m) return null;
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${m[1]}`, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "PostadorAutomatico/1.0 (tweet-print)" },
    });
    if (!res.ok) return null;
    interface FxTweet {
      text?: string;
      author?: { screen_name?: string; name?: string; avatar_url?: string };
      media?: { photos?: Array<{ url?: string }> };
      quote?: FxTweet;
    }
    const json = (await res.json()) as { tweet?: FxTweet };
    const t = json.tweet;
    if (!t?.text) return null;
    let avatarUrl: string | null = null;
    if (t.author?.avatar_url) {
      try {
        if (TWIMG_RE.test(new URL(t.author.avatar_url).hostname)) {
          avatarUrl = t.author.avatar_url;
        }
      } catch {
        avatarUrl = null;
      }
    }
    // M-158/M-172 — TODAS as fotos do post (e do citado), só do CDN oficial,
    // dedup e cap. A 1ª segue embutida no card; as demais viram slides.
    const photoUrls: string[] = [];
    const rawPhotos = [
      ...(t.media?.photos ?? []),
      ...(t.quote?.media?.photos ?? []),
    ];
    for (const p of rawPhotos) {
      if (!p.url || photoUrls.includes(p.url)) continue;
      try {
        if (TWIMG_RE.test(new URL(p.url).hostname)) photoUrls.push(p.url);
      } catch {
        // URL malformada — pula
      }
      if (photoUrls.length >= MAX_PRINT_PHOTOS) break;
    }
    return {
      text: t.text.trim(),
      authorName: t.author?.name ?? null,
      authorHandle: t.author?.screen_name ?? null,
      avatarUrl,
      photoUrl: photoUrls[0] ?? null,
      photoUrls,
    };
  } catch {
    return null;
  }
}
