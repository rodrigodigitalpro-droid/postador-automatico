/**
 * publish-approved-core — Lógica pura/testável da task publish-approved.
 *
 * Publica UMA linha de `publications` aprovada via um MetaApiClient.
 * Não toca no banco diretamente: recebe os dados já carregados (publicação +
 * conta social) e um cliente Meta, e retorna o mediaId. A task envolve isto
 * com lookup no banco, UPDATEs de status e try/catch por item.
 *
 * Caption final = caption + "\n\n" + hashtags (ESPELHA publish-task.ts).
 * O token NUNCA é logado.
 */

/** Cliente Meta mínimo (subset de MetaApiClient) — facilita mocking nos testes. */
export interface MetaPublisher {
  publishImage(imageUrl: string, caption: string): Promise<string>;
  publishCarousel(imageUrls: string[], caption: string): Promise<string>;
  publishReel(
    videoUrl: string,
    caption: string,
    coverUrl?: string | null
  ): Promise<string>;
}

/** Linha de publicação relevante para publicar (subset). */
export interface PublishablePublication {
  id: string;
  format: string;
  caption: string | null;
  hashtags: string | null;
  mediaUrl: string | null;
  mediaUrls: string | null;
  /** W-41 — capa/thumbnail do reel (cover_url do REELS). Opcional/nullable. */
  coverUrl?: string | null;
}

/**
 * Monta a caption final no MESMO padrão de publish-task.ts:
 * caption + "\n\n" + hashtags (quando há hashtags). hashtags já vem como string
 * única do banco (formato do seed); usada como está.
 */
export function buildFullCaption(
  caption: string | null,
  hashtags: string | null
): string {
  const base = caption ?? "";
  const tags = (hashtags ?? "").trim();
  return base + (tags ? "\n\n" + tags : "");
}

/**
 * Publica a publicação aprovada conforme o formato e retorna o platformMediaId.
 * Lança erro com mensagem clara em caso de dados inválidos ou falha de API.
 */
export async function publishApprovedPublication(
  pub: PublishablePublication,
  client: MetaPublisher
): Promise<string> {
  const fullCaption = buildFullCaption(pub.caption, pub.hashtags);

  switch (pub.format) {
    case "image": {
      if (!pub.mediaUrl) {
        throw new Error(`publicação ${pub.id} (image) sem mediaUrl`);
      }
      return client.publishImage(pub.mediaUrl, fullCaption);
    }
    case "carousel": {
      if (!pub.mediaUrls) {
        throw new Error(`publicação ${pub.id} (carousel) sem mediaUrls`);
      }
      let urls: unknown;
      try {
        urls = JSON.parse(pub.mediaUrls);
      } catch {
        throw new Error(
          `publicação ${pub.id} (carousel) com mediaUrls JSON inválido`
        );
      }
      if (!Array.isArray(urls) || urls.length < 2) {
        throw new Error(
          `publicação ${pub.id} (carousel) precisa de pelo menos 2 mediaUrls`
        );
      }
      return client.publishCarousel(urls as string[], fullCaption);
    }
    case "reel": {
      if (!pub.mediaUrl) {
        throw new Error(`publicação ${pub.id} (reel) sem mediaUrl`);
      }
      // W-41 — passa cover_url SÓ quando há capa (mantém compat. retroativa:
      // sem capa, a chamada é idêntica ao comportamento anterior).
      return pub.coverUrl
        ? client.publishReel(pub.mediaUrl, fullCaption, pub.coverUrl)
        : client.publishReel(pub.mediaUrl, fullCaption);
    }
    default:
      throw new Error(
        `publicação ${pub.id} com formato desconhecido: ${pub.format}`
      );
  }
}
