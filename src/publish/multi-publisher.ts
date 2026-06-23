// src/publish/multi-publisher.ts
//
// DISPATCHER MULTIPLATAFORMA (v4.2): publica UMA publicação em UMA
// plataforma, adaptando o conteúdo ao que a rede aceita:
//   instagram → fluxo Meta existente (image/carousel/reel)
//   threads   → texto / imagem / vídeo / CARROSSEL nativo (2–20 imgs) + legenda ≤500
//   youtube   → Shorts (apenas reel)
//   tiktok/linkedin → aguardando credenciais externas (F-10/F-11)
//   kwai      → sem API pública oficial de publicação
//
// Tokens chegam DECIFRADOS do chamador e NUNCA são logados.

import type { Platform } from "./platforms.js";
import { MetaApiClient } from "./meta-client.js";
import { ThreadsApiClient, buildThreadsCaption } from "./threads-client.js";
import { publishShort } from "./youtube-client.js";
import {
  publishApprovedPublication,
  buildFullCaption,
  type PublishablePublication,
} from "../orchestration/publish-approved-core.js";

/** Conta conectada mínima para publicar (token já decifrado). */
export interface ConnectedAccount {
  platformAccountId: string;
  accessToken: string;
  refreshToken: string | null;
}

/**
 * Erro de plataforma indisponível — NÃO é bug nem falha transitória; o
 * chamador grava como failureReason do alvo sem derrubar as outras redes.
 */
export class PlatformUnavailableError extends Error {}

/** Faz o parse do JSON `mediaUrls` da publicação → lista de URLs (ou null). */
function parseCarouselUrls(pub: PublishablePublication): string[] | null {
  if (!pub.mediaUrls) return null;
  try {
    const urls: unknown = JSON.parse(pub.mediaUrls);
    if (Array.isArray(urls)) {
      // descarta não-strings E strings vazias/em-branco (URLs inválidas)
      const strs = urls.filter(
        (u): u is string => typeof u === "string" && u.trim().length > 0
      );
      return strs.length > 0 ? strs : null;
    }
  } catch {
    /* cai no null */
  }
  return null;
}

function firstCarouselUrl(pub: PublishablePublication): string | null {
  return parseCarouselUrls(pub)?.[0] ?? null;
}

/**
 * Publica `pub` na `platform` usando a `account` conectada.
 * Retorna o id da mídia na plataforma. Lança em falha.
 */
export async function publishToPlatform(
  platform: Platform,
  pub: PublishablePublication,
  account: ConnectedAccount
): Promise<string> {
  const caption = buildFullCaption(pub.caption, pub.hashtags);

  switch (platform) {
    case "instagram": {
      const client = new MetaApiClient(
        account.platformAccountId,
        account.accessToken
      );
      return publishApprovedPublication(pub, client);
    }

    case "threads": {
      const client = new ThreadsApiClient(
        account.platformAccountId,
        account.accessToken
      );
      // Threads é TEXT-FIRST: legenda ENXUTA (hook + CTA, sem o bloco de
      // hashtags do IG), não o cross-post cru. Ver buildThreadsCaption.
      const threadsCaption = buildThreadsCaption(pub.caption, pub.hashtags);
      if (pub.format === "reel" && pub.mediaUrl) {
        return client.publishVideo(pub.mediaUrl, threadsCaption);
      }
      // Carrossel NATIVO no Threads — antes ia só a capa, agora sobe o carrossel
      // inteiro (o client limita a 7). Degrada graciosamente: 1 imagem vira post
      // de imagem única; mediaUrls vazio/inválido cai em publishText.
      if (pub.format === "carousel") {
        const urls = parseCarouselUrls(pub);
        if (urls && urls.length >= 2) {
          return client.publishCarousel(urls, threadsCaption);
        }
        if (urls && urls.length === 1) {
          return client.publishImage(urls[0], threadsCaption);
        }
      }
      const imageUrl =
        pub.format === "carousel" ? firstCarouselUrl(pub) : pub.mediaUrl;
      if (imageUrl) {
        return client.publishImage(imageUrl, threadsCaption);
      }
      return client.publishText(threadsCaption);
    }

    case "youtube": {
      if (pub.format !== "reel" || !pub.mediaUrl) {
        throw new PlatformUnavailableError(
          "YouTube Shorts aceita apenas vídeo (reel)."
        );
      }
      if (!account.refreshToken) {
        throw new PlatformUnavailableError(
          "Canal do YouTube sem refresh token — reconecte em Configurações."
        );
      }
      return publishShort(pub.mediaUrl, caption, account.refreshToken);
    }

    case "tiktok":
      throw new PlatformUnavailableError(
        "TikTok aguarda auditoria da Content Posting API (ação F-10 do fundador)."
      );

    case "linkedin":
      throw new PlatformUnavailableError(
        "LinkedIn aguarda aprovação do tier da Community API (ação F-11 do fundador)."
      );

    case "kwai":
      throw new PlatformUnavailableError(
        "Kwai não oferece API pública oficial de publicação — automação indisponível."
      );
  }
}
