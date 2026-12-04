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
// M-175 — Página do Facebook vinculada ao IG (mesmo token Meta).
import {
  resolveFacebookPage,
  publishPagePhoto,
  publishPageCarousel,
  publishPageReel,
} from "./facebook-client.js";
import { ThreadsApiClient, buildThreadsCaption } from "./threads-client.js";
import { publishShort, buildShortStatus } from "./youtube-client.js";
import {
  publishViaZernio,
  zernioEnabled,
  type ZernioMediaItem,
} from "./zernio-client.js";
import {
  publishApprovedPublication,
  buildFullCaption,
  type PublishablePublication,
} from "../orchestration/publish-approved-core.js";
import { resolvePublishMediaUrl } from "./audio-policy.js";
import { wantsAiLabel, youtubeNeedsSyntheticLabel } from "./ai-label.js";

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
/**
 * M-199 — teto de duração do Story de vídeo na Graph API (segundos).
 *
 * O reel vai até 300s (limite do Threads, M-164); o Story para em 60. Quando a
 * duração do post é desconhecida (não há coluna pra ela hoje), publicamos e
 * deixamos a Meta decidir — o alvo falha isolado, sem tocar no feed.
 */
export const STORY_MAX_SECONDS = 60;

export class PlatformUnavailableError extends Error {}

/**
 * Fase 15 (M-273) — o que o publish devolve além do id: se o rótulo de IA
 * foi enviado (true), recusado e o post saiu sem ele (false) ou se não havia
 * rótulo a enviar (null). O chamador grava em publication_targets.
 */
export interface PublishReport {
  aiLabelSent: boolean | null;
}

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

/** M-142 — mídia do LinkedIn via Zernio: imagem única ou carrossel de imagens. */
function linkedinMediaItems(pub: PublishablePublication): ZernioMediaItem[] {
  if (pub.format === "image" && pub.mediaUrl) {
    return [{ type: "image", url: pub.mediaUrl }];
  }
  if (pub.format === "carousel") {
    const urls = parseCarouselUrls(pub) ?? [];
    // LinkedIn aceita até 20 imagens/post — nosso carrossel máx 10, folgado.
    return urls.map((url) => ({ type: "image" as const, url }));
  }
  return [];
}

/**
 * Publica `pub` na `platform` usando a `account` conectada.
 * Retorna o id da mídia na plataforma. Lança em falha.
 */
export async function publishToPlatform(
  platform: Platform,
  pub: PublishablePublication,
  account: ConnectedAccount,
  report?: PublishReport
): Promise<string> {
  const caption = buildFullCaption(pub.caption, pub.hashtags);
  // Fase 15 (M-273) — rótulo de IA só em post com avatar e flag ligada.
  const aiLabel = wantsAiLabel(pub);
  if (report) report.aiLabelSent = null;

  switch (platform) {
    case "instagram": {
      const client = new MetaApiClient(
        account.platformAccountId,
        account.accessToken
      );
      client.setAiLabel(aiLabel);
      const igId = await publishApprovedPublication(pub, client);
      if (report) report.aiLabelSent = client.aiLabelSent;
      return igId;
    }

    case "instagram_story": {
      // M-199 — STORY do mesmo reel que foi pro feed. A `account` recebida é a
      // CONTA DO INSTAGRAM (mesmo token; o caller resolve igual ao facebook).
      //
      // Sai do MESMO arquivo já no R2 — sem render novo, sem compute a mais.
      // Usa a variante COM trilha (mediaUrl): Story é território de IG, não do
      // YouTube, então a política de áudio do M-140 não se aplica aqui.
      if (!pub.mediaUrl) {
        throw new PlatformUnavailableError(
          "Story exige vídeo — publicação sem media_url"
        );
      }
      // ── M-204 — A VARIANTE CORTADA TEM PRECEDÊNCIA ────────────────────
      // Reel acima de 60s ganha na montagem uma variante de 59s com a CTA
      // "assista ao reel completo no feed" queimada no rodapé. Quando ela
      // existe, é ELA que vai pro Story — o feed segue com o reel inteiro.
      const storyUrl = pub.storyMediaUrl ?? pub.mediaUrl;

      // Teto de 60s da Meta pro Story (o reel vai a 300s no Threads). Acima
      // disso a API recusa o container: barramos ANTES de gastar a chamada, e
      // o alvo falha com motivo legível em vez de erro cru da Meta. O feed
      // NÃO é afetado — Story é alvo próprio e falha isolado (M-176).
      //
      // M-204 — ESTE GUARD FICOU INERTE DO M-199 ATÉ 09/08/2026. Ele depende
      // de `durationSeconds`, que era declarado na interface mas NÃO existia
      // como coluna — o M-199 registrou por escrito a decisão de não criá-la
      // ("um caso que quase não ocorre; os reels medidos ficam entre 32s e
      // 55s"). O campo chegava sempre undefined, o `if` nunca foi verdadeiro,
      // e um reel de 66,97s foi parar na Meta, que recusou o container. A
      // medição do histórico desmentiu a premissa: ~1 em 4 reels passa de 60s.
      // Agora a coluna existe e este guard é a rede de segurança para quando
      // a variante NÃO pôde ser gerada (ffmpeg ou upload falharam).
      const dur = pub.durationSeconds ?? null;
      if (!pub.storyMediaUrl && dur !== null && dur > STORY_MAX_SECONDS) {
        throw new PlatformUnavailableError(
          `reel de ${Math.round(dur)}s passa do teto de ${STORY_MAX_SECONDS}s do Story e a variante cortada não foi gerada — o post seguiu no feed, só o Story foi pulado`
        );
      }
      const igStory = new MetaApiClient(
        account.platformAccountId,
        account.accessToken
      );
      // Fase 15 (M-273; RB59 [A VALIDAR]) — rótulo também no container do Story.
      igStory.setAiLabel(aiLabel);
      const storyId = await igStory.publishStory(storyUrl);
      if (report) report.aiLabelSent = igStory.aiLabelSent;
      return storyId;
    }

    case "facebook": {
      // M-175 — Página do Facebook vinculada ao IG: a `account` recebida é a
      // CONTA DO INSTAGRAM (mesmo User token Meta — o caller resolve assim).
      // Daqui derivamos o Page token e publicamos direto na Página (a Meta
      // não cruza posts de API; ver facebook-client).
      const page = await resolveFacebookPage(
        account.accessToken,
        account.platformAccountId
      );
      if (!page) {
        throw new PlatformUnavailableError(
          "nenhuma Página do Facebook encontrada no token — confira o vínculo IG↔Página e reconecte o Instagram (o token precisa do escopo pages_manage_posts)"
        );
      }
      if (pub.format === "reel" && pub.mediaUrl) {
        return publishPageReel(page, pub.mediaUrl, caption);
      }
      if (pub.format === "carousel") {
        const urls = parseCarouselUrls(pub);
        if (urls && urls.length >= 2) {
          return publishPageCarousel(page, urls, caption);
        }
        if (urls && urls.length === 1) {
          return publishPagePhoto(page, urls[0], caption);
        }
      }
      if (pub.format === "image" && pub.mediaUrl) {
        return publishPagePhoto(page, pub.mediaUrl, caption);
      }
      throw new PlatformUnavailableError(
        `formato '${pub.format}' sem mídia utilizável pra Página do Facebook`
      );
    }

    case "threads": {
      const client = new ThreadsApiClient(
        account.platformAccountId,
        account.accessToken
      );
      client.setAiLabel(aiLabel);
      const done = (id: string): string => {
        if (report) report.aiLabelSent = client.aiLabelSent;
        return id;
      };
      // P-0009/T-02 (Playbook §8.18.7) — o texto do produtor sai INTEIRO, sem
      // buildThreadsCaption (que corta o miolo e leva o link para o fim) e sem
      // fitThreadsText (que corta o fim). Acima de 500: o alvo falha e nada sai.
      if (pub.origem === "produtor" && pub.format === "text") {
        const texto = (pub.caption ?? "").trim();
        if (texto.length > 500) {
          throw new PlatformUnavailableError(
            `texto do produtor com ${texto.length} caracteres passa do teto de 500 do Threads; nada foi publicado`
          );
        }
        return done(await client.publishTextExato(texto));
      }
      // Threads é TEXT-FIRST: legenda ENXUTA (hook + CTA, sem o bloco de
      // hashtags do IG), não o cross-post cru. Ver buildThreadsCaption.
      const threadsCaption = buildThreadsCaption(pub.caption, pub.hashtags);
      if (pub.format === "reel" && pub.mediaUrl) {
        return done(await client.publishVideo(pub.mediaUrl, threadsCaption));
      }
      // Carrossel NATIVO no Threads — antes ia só a capa, agora sobe o carrossel
      // inteiro (o client limita a 7). Degrada graciosamente: 1 imagem vira post
      // de imagem única; mediaUrls vazio/inválido cai em publishText.
      if (pub.format === "carousel") {
        const urls = parseCarouselUrls(pub);
        if (urls && urls.length >= 2) {
          return done(await client.publishCarousel(urls, threadsCaption));
        }
        if (urls && urls.length === 1) {
          return done(await client.publishImage(urls[0], threadsCaption));
        }
      }
      const imageUrl =
        pub.format === "carousel" ? firstCarouselUrl(pub) : pub.mediaUrl;
      if (imageUrl) {
        return done(await client.publishImage(imageUrl, threadsCaption));
      }
      return done(await client.publishText(threadsCaption));
    }

    case "youtube": {
      // M-140 — o YouTube recebe a variante SEM trilha de biblioteca
      // (Content ID reivindica Pixabay e bloqueia o Short — M-139); as
      // outras redes recebem a variante COM música. Fallback: mediaUrl
      // (posts pré-M-140 já saíam mudos quando miravam YouTube).
      const ytMediaUrl = resolvePublishMediaUrl(
        "youtube",
        pub.mediaUrl,
        pub.mediaUrlNoMusic
      );
      if (pub.format !== "reel" || !ytMediaUrl) {
        throw new PlatformUnavailableError(
          "YouTube Shorts aceita apenas vídeo (reel)."
        );
      }
      if (!account.refreshToken) {
        throw new PlatformUnavailableError(
          "Canal do YouTube sem refresh token — reconecte em Configurações."
        );
      }
      // M-276 (Playbook v1.1, RB55s/RB55t) — declara conteúdo sintético só
      // com avatar ou no vídeo de terceiro do radar; o resto sai sem.
      const synthetic = youtubeNeedsSyntheticLabel(pub);
      const ytId = await publishShort(ytMediaUrl, caption, account.refreshToken, {
        synthetic,
      });
      // M-273 — registra o rótulo enviado quando havia rótulo a enviar.
      if (report && synthetic) {
        report.aiLabelSent = buildShortStatus(true).containsSyntheticMedia;
      }
      return ytId;
    }

    case "tiktok": {
      // M-142 — TikTok via ZERNIO (parceiro auditado; post público sem app
      // próprio). Adormecido sem ZERNIO_API_KEY + ZERNIO_ACCOUNT_TIKTOK.
      // account.platformAccountId = _id da conta no Zernio (env, fase 1).
      if (!zernioEnabled()) {
        throw new PlatformUnavailableError(
          "TikTok publica via Zernio — configure ZERNIO_API_KEY e ZERNIO_ACCOUNT_TIKTOK no motor (M-142)."
        );
      }
      // M-156 — além do reel, o TikTok aceita FOTOS (Photo Mode): imagem
      // única e carrossel viram photo post (o zernio-client monta media_type
      // "photo" + description + auto_add_music).
      let tiktokMedia: ZernioMediaItem[] = [];
      if (pub.format === "reel" && pub.mediaUrl) {
        tiktokMedia = [{ type: "video", url: pub.mediaUrl }];
      } else if (pub.format === "image" && pub.mediaUrl) {
        tiktokMedia = [{ type: "image", url: pub.mediaUrl }];
      } else if (pub.format === "carousel") {
        const urls = parseCarouselUrls(pub) ?? [];
        // TikTok aceita até 35 imagens — nosso carrossel máx 10, folgado.
        tiktokMedia = urls.map((url) => ({ type: "image" as const, url }));
      }
      if (tiktokMedia.length === 0) {
        throw new PlatformUnavailableError(
          "TikTok aceita vídeo (reel), imagem ou carrossel de imagens neste pipeline."
        );
      }
      return publishViaZernio({
        platform: "tiktok",
        accountId: account.platformAccountId,
        caption,
        media: tiktokMedia,
        publicationId: pub.id,
      });
    }

    case "linkedin": {
      // M-142 — LinkedIn via ZERNIO (mesma camada). Formatos do nosso
      // pipeline: image e carousel (PLATFORM_FORMATS).
      if (!zernioEnabled()) {
        throw new PlatformUnavailableError(
          "LinkedIn publica via Zernio — configure ZERNIO_API_KEY e ZERNIO_ACCOUNT_LINKEDIN no motor (M-142)."
        );
      }
      const media = linkedinMediaItems(pub);
      if (media.length === 0) {
        throw new PlatformUnavailableError(
          "LinkedIn aceita imagem ou carrossel de imagens neste pipeline."
        );
      }
      return publishViaZernio({
        platform: "linkedin",
        accountId: account.platformAccountId,
        caption,
        media,
        publicationId: pub.id,
      });
    }

    case "kwai":
      throw new PlatformUnavailableError(
        "Kwai não oferece API pública oficial de publicação — automação indisponível."
      );
  }
}
