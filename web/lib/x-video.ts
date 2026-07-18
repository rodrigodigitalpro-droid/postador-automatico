// M-123 — resolvedor de vídeo do X/Twitter pro Radar de Virais.
//
// CONTEXTO (pedido do fundador): a busca automática grátis não alcança onde os
// virais do nicho vivem (IG/X — APIs pagas ou inexistentes). O X vira a fonte
// PRIMÁRIA com curadoria humana: o fundador cola o link do post e o Postador
// resolve o MP4 sozinho via fxtwitter (serviço público de embed, sem chave,
// mesma infra que o Discord/Telegram usam pra preview). Com video_url
// preenchido, o candidato destrava o "Montar reel" E o piloto automático
// (M-119c) pode consumi-lo no slot de reel.
//
// Falha graciosa SEMPRE: qualquer erro → null → o link é parqueado como antes.

/** Hosts aceitos como link de post do X (inclui os espelhos de embed). */
const X_HOSTS = /(^|\.)(x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)$/i;

/** Extrai o ID numérico do status de um link do X. PURA; null se não for X. */
export function parseXStatusUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!X_HOSTS.test(url.hostname)) return null;
  // Formatos: /user/status/123, /i/status/123 (+ sufixos /video/1, ?s=..).
  const m = /\/(?:[A-Za-z0-9_]{1,20}|i)\/status(?:es)?\/(\d{6,25})/.exec(
    url.pathname,
  );
  return m ? m[1] : null;
}

export interface ResolvedXVideo {
  /** MP4 direto (video.twimg.com) — vai pro video_url do candidato. */
  videoUrl: string;
  thumbnailUrl: string | null;
  /** Texto do tweet (vira o title do candidato — o fundador reconhece). */
  text: string | null;
  /** @handle do autor (crédito na legenda do tweet-reel). */
  author: string | null;
  /** Views do post quando o fxtwitter expõe (vira o score). */
  views: number;
}

/** Só aceitamos MP4 servido pelo CDN oficial do X (allowlist anti-SSRF —
 * espelha a régua do SAFE_MEDIA_HOSTS do motor, que também precisa listar
 * twimg.com pro download na montagem). */
const TWIMG_RE = /(^|\.)twimg\.com$/i;

/** M-151 — post do X resolvido por INTEIRO (com ou sem vídeo). */
export interface ResolvedXPost {
  /** O post tem vídeo utilizável (CDN oficial)? */
  hasVideo: boolean;
  /** MP4 direto quando hasVideo (video.twimg.com). */
  videoUrl: string | null;
  thumbnailUrl: string | null;
  /** Texto do post (combinado com o citado quando há quote — M-134). */
  text: string | null;
  /** @handle do autor (crédito). */
  author: string | null;
  /** Nome de exibição do autor (o card de print mostra os dois). */
  authorName: string | null;
  /** Avatar do autor (pbs.twimg.com) — o print usa a foto real. */
  avatarUrl: string | null;
  views: number;
}

/**
 * M-151 — resolve um post do X por inteiro via api.fxtwitter.com: texto,
 * autor, avatar e (quando houver) o vídeo. Um post de TEXTO PURO volta com
 * hasVideo=false e o texto preenchido — vira candidato de tweet-PRINT.
 * Timeout curto e falha graciosa (null).
 */
export async function resolveXPost(
  statusUrl: string,
): Promise<ResolvedXPost | null> {
  const id = parseXStatusUrl(statusUrl);
  if (!id) return null;
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${id}`, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'PostadorAutomatico/1.0 (radar de virais)' },
    });
    if (!res.ok) return null;
    interface FxTweet {
      text?: string;
      views?: number;
      author?: {
        screen_name?: string;
        name?: string;
        avatar_url?: string;
      };
      media?: {
        videos?: Array<{ url?: string; thumbnail_url?: string; type?: string }>;
        // M-158 — FOTOS do post (post de texto+imagem vira print COM a imagem).
        photos?: Array<{ url?: string; type?: string }>;
      };
      quote?: FxTweet;
    }
    const json = (await res.json()) as { code?: number; tweet?: FxTweet };
    const tweet = json.tweet;
    const pickVideo = (t: FxTweet | undefined) =>
      t?.media?.videos?.find((v) => Boolean(v.url));
    // M-132 — QUOTE-TWEET (caso real: @higgsfield_ai comentando por cima do
    // post com o vídeo): o texto/contexto vive no tweet DE FORA e o vídeo no
    // CITADO. Sem este fallback o link parqueava sem vídeo e sem frase.
    const video = pickVideo(tweet) ?? pickVideo(tweet?.quote);
    // Anti-SSRF: só MP4 do CDN oficial do X (vídeo fora do CDN = sem vídeo).
    let videoUrl: string | null = null;
    if (video?.url) {
      try {
        if (TWIMG_RE.test(new URL(video.url).hostname)) videoUrl = video.url;
      } catch {
        videoUrl = null;
      }
    }

    // M-134 — o tweet CITADO carrega o ASSUNTO (caso real: o comentário de
    // fora dizia "our Chief Motion Designer built this feature" sem nomear a
    // feature — o citado dizia O QUE ela faz). Combinar os dois dá à IA o
    // contexto completo pra frase/legenda serem ESPECÍFICAS, não genéricas.
    const outerText = tweet?.text?.trim() ?? "";
    const quoteText = tweet?.quote?.text?.trim() ?? "";
    const combined =
      outerText && quoteText && outerText !== quoteText
        ? `${outerText}\n\n[post citado] ${quoteText}`
        : outerText || quoteText;

    // Avatar só do CDN oficial (pbs.twimg.com) — mesma régua anti-SSRF.
    let avatarUrl: string | null = null;
    const rawAvatar = tweet?.author?.avatar_url;
    if (rawAvatar) {
      try {
        if (TWIMG_RE.test(new URL(rawAvatar).hostname)) avatarUrl = rawAvatar;
      } catch {
        avatarUrl = null;
      }
    }

    // M-158 — FOTO do post (1ª, do CDN oficial): num post de texto+imagem
    // ela vira o thumb do card do radar E a imagem embutida do print.
    let photoUrl: string | null = null;
    const rawPhoto =
      tweet?.media?.photos?.find((p) => Boolean(p.url))?.url ??
      tweet?.quote?.media?.photos?.find((p) => Boolean(p.url))?.url;
    if (rawPhoto) {
      try {
        if (TWIMG_RE.test(new URL(rawPhoto).hostname)) photoUrl = rawPhoto;
      } catch {
        photoUrl = null;
      }
    }

    return {
      hasVideo: Boolean(videoUrl),
      videoUrl,
      thumbnailUrl: video?.thumbnail_url ?? photoUrl ?? null,
      text: combined ? combined.slice(0, 500) : null,
      author: tweet?.author?.screen_name ? `@${tweet.author.screen_name}` : null,
      authorName: tweet?.author?.name ?? null,
      avatarUrl,
      views: Number.isFinite(tweet?.views) ? Number(tweet?.views) : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve o vídeo de um post do X via api.fxtwitter.com. Timeout curto e
 * falha graciosa (null) — o caller parqueia o link como antes.
 * (M-151: agora é um adaptador fino sobre resolveXPost — contrato preservado.)
 */
export async function resolveXVideo(
  statusUrl: string,
): Promise<ResolvedXVideo | null> {
  const post = await resolveXPost(statusUrl);
  if (!post?.hasVideo || !post.videoUrl) return null;
  return {
    videoUrl: post.videoUrl,
    thumbnailUrl: post.thumbnailUrl,
    text: post.text,
    author: post.author,
    views: post.views,
  };
}
