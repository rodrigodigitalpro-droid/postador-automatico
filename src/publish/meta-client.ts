import { AbortTaskRunError, retry } from "@trigger.dev/sdk";
import {
  throwClassifiedError,
  isFatalContainerStatus,
  isMediaNotReadyMetaError,
  getMetaErrorCode,
} from "./error-classifier.js";
import { META_GRAPH_BASE } from "./meta-api-version.js";

const META_API_BASE = META_GRAPH_BASE;

export class MetaApiClient {
  constructor(
    private igUserId: string,
    private accessToken: string
  ) {}

  /**
   * Publica imagem única.
   * Step 1: POST /{ig-user-id}/media (image_url, caption)
   * Step 2: POST /{ig-user-id}/media_publish (creation_id)
   * M-171 — o publish espera o container ficar pronto (retry no 9007): caso
   * real 21/07, a Meta demorou a processar UMA imagem e o post saiu "2 de 3
   * redes" até o ciclo seguinte. Mesma paciência do reel (M-83).
   */
  async publishImage(imageUrl: string, caption: string): Promise<string> {
    const containerId = await this.createMediaContainer({
      image_url: imageUrl,
      caption,
    });
    return this.publishContainerWhenReady(containerId);
  }

  /**
   * Publica carrossel.
   * Step 1: POST /{ig-user-id}/media (is_carousel_item=true) para cada slide
   * Step 2: POST /{ig-user-id}/media (media_type=CAROUSEL, children=[...], caption)
   * Step 3: POST /{ig-user-id}/media_publish (creation_id)
   */
  async publishCarousel(imageUrls: string[], caption: string): Promise<string> {
    // Step 1: Criar containers filhos
    const childIds: string[] = [];
    for (const url of imageUrls) {
      const childId = await this.createMediaContainer({
        image_url: url,
        is_carousel_item: "true",
      });
      childIds.push(childId);
    }

    // Step 2: Criar container pai
    const carouselId = await this.createMediaContainer({
      media_type: "CAROUSEL",
      children: childIds.join(","),
      caption,
    });

    // Step 3: Publicar (M-171 — com espera pro container ficar pronto; o pai
    // de carrossel também processa assíncrono e pode devolver 9007).
    return this.publishContainerWhenReady(carouselId);
  }

  /**
   * Publica Reel.
   * Step 1: POST /{ig-user-id}/media (media_type=REELS, video_url[, cover_url])
   * Step 2: Poll GET /{container-id}?fields=status_code até FINISHED
   * Step 3: POST /{ig-user-id}/media_publish (creation_id)
   *
   * W-41 — `coverUrl` (opcional): capa/thumbnail do reel. A Graph API de REELS
   * aceita `cover_url` no container. Quando ausente/null, o container é criado
   * exatamente como antes (sem cover_url) — fallback gracioso.
   */
  async publishReel(
    videoUrl: string,
    caption: string,
    coverUrl?: string | null
  ): Promise<string> {
    // Step 1: Criar container (inclui cover_url só quando há capa).
    const containerParams: Record<string, string> = {
      media_type: "REELS",
      video_url: videoUrl,
      caption,
    };
    if (coverUrl) {
      containerParams.cover_url = coverUrl;
    }
    const containerId = await this.createMediaContainer(containerParams);

    // Step 2: Poll até FINISHED (usa retry.onThrow do Trigger.dev)
    await retry.onThrow(
      async ({ attempt }) => {
        const status = await this.checkContainerStatus(containerId);

        if (isFatalContainerStatus(status)) {
          throw new AbortTaskRunError(
            `Container ${containerId} falhou com status: ${status}`
          );
        }

        if (status !== "FINISHED") {
          throw new Error(
            `Container ${containerId} ainda processando: ${status} (tentativa ${attempt})`
          );
        }
      },
      {
        maxAttempts: 10,
        minTimeoutInMs: 30000, // 30s entre polls
        maxTimeoutInMs: 60000, // máx 60s
        factor: 1, // intervalo fixo (sem backoff — poll constante)
        randomize: false,
      }
    );

    // Step 3: Publicar com espera pro container ficar pronto (M-83/M-171).
    return this.publishContainerWhenReady(containerId);
  }

  /**
   * M-199 — Publica STORY (vídeo) no Instagram.
   *
   * Mesmo endpoint, mesmo token e mesmo escopo (`instagram_content_publish`)
   * do reel: muda só `media_type=STORIES`. A Graph API v22 aceita o mesmo
   * `video_url` — por isso o Story sai do MESMO arquivo já no R2, sem render
   * novo, sem custo de compute a mais.
   *
   * DIFERENÇAS que o chamador precisa respeitar:
   *   • Story NÃO tem legenda. A API ignora `caption` aqui — mandar seria
   *     ruído. O texto do post vive no feed; o Story é o empurrão de alcance.
   *   • Teto de 60s (contra os 300s do reel do Threads). Acima disso a Meta
   *     recusa o container, então o chamador filtra ANTES de gastar a chamada.
   *   • Expira em 24h. Não há o que limpar do nosso lado.
   *
   * O poll de status e o `publishContainerWhenReady` são os mesmos do reel —
   * inclusive a paciência do M-171 pro "media not ready" (9007).
   */
  async publishStory(videoUrl: string): Promise<string> {
    const containerId = await this.createMediaContainer({
      media_type: "STORIES",
      video_url: videoUrl,
    });

    await retry.onThrow(
      async ({ attempt }) => {
        const status = await this.checkContainerStatus(containerId);
        if (isFatalContainerStatus(status)) {
          throw new AbortTaskRunError(
            `Container de Story ${containerId} falhou com status: ${status}`
          );
        }
        if (status !== "FINISHED") {
          throw new Error(
            `Container de Story ${containerId} ainda processando: ${status} (tentativa ${attempt})`
          );
        }
      },
      {
        maxAttempts: 10,
        minTimeoutInMs: 30000,
        maxTimeoutInMs: 60000,
        factor: 1,
        randomize: false,
      }
    );

    return this.publishContainerWhenReady(containerId);
  }

  // --- Métodos privados ---

  /**
   * M-83/M-171 — media_publish com paciência pro "media not ready"
   * (#601/9007/2207001): há uma janela em que o container existe (ou até diz
   * FINISHED) mas o media_publish ainda devolve "Media ID is not available".
   * Nasceu no reel (M-83) e foi promovido a caminho ÚNICO de todos os
   * formatos (M-171) depois do caso real de 21/07: uma IMAGEM caiu no 9007 e
   * o post ficou "publicado em 2 de 3 redes" por 10min até o ciclo seguinte.
   * Retenta in-line por até ~2min (backoff 8s→40s); QUALQUER outro erro
   * propaga na hora. Esgotou → propaga e o publish-approved defere o alvo
   * (a rede de segurança do ciclo de 10min continua valendo).
   */
  private async publishContainerWhenReady(containerId: string): Promise<string> {
    const MAX_PUBLISH_TRIES = 5;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.publishContainer(containerId);
      } catch (err) {
        const code = getMetaErrorCode(err) ?? -1;
        if (isMediaNotReadyMetaError(code) && attempt < MAX_PUBLISH_TRIES) {
          await new Promise((r) =>
            setTimeout(r, Math.min(8000 * attempt, 40000))
          );
          continue;
        }
        throw err;
      }
    }
  }

  private async createMediaContainer(
    params: Record<string, string>
  ): Promise<string> {
    const url = `${META_API_BASE}/${this.igUserId}/media`;
    const body = new URLSearchParams({
      ...params,
      access_token: this.accessToken,
    });

    const res = await fetch(url, {
      method: "POST",
      body,
      // AUD-F2 — timeout de 30s na criação de container. Sem ele, um fetch
      // pendurado na Graph API (sem resposta) segurava o run inteiro até o kill
      // de maxDuration (480s), consumindo o lote todo por causa de UMA chamada.
      signal: AbortSignal.timeout(30_000),
    });

    const data = (await res.json()) as {
      id?: string;
      error?: { code: number; message: string };
    };

    if (!res.ok || data.error) {
      const code = data.error?.code ?? res.status;
      const msg = data.error?.message ?? `HTTP ${res.status}`;
      throwClassifiedError(code, msg, {
        endpoint: "media",
        params: Object.keys(params),
      });
    }

    return data.id!;
  }

  private async publishContainer(containerId: string): Promise<string> {
    const url = `${META_API_BASE}/${this.igUserId}/media_publish`;
    const body = new URLSearchParams({
      creation_id: containerId,
      access_token: this.accessToken,
    });

    const res = await fetch(url, {
      method: "POST",
      body,
      // AUD-F2 — timeout de 30s na publicação do container. Mesma razão do
      // createMediaContainer: uma chamada pendurada consumia o run de 480s.
      signal: AbortSignal.timeout(30_000),
    });

    const data = (await res.json()) as {
      id?: string;
      error?: { code: number; message: string };
    };

    if (!res.ok || data.error) {
      const code = data.error?.code ?? res.status;
      const msg = data.error?.message ?? `HTTP ${res.status}`;
      throwClassifiedError(code, msg, { endpoint: "media_publish", containerId });
    }

    return data.id!;
  }

  private async checkContainerStatus(containerId: string): Promise<string> {
    const url = `${META_API_BASE}/${containerId}?fields=status_code&access_token=${this.accessToken}`;

    // AUD-F2 — timeout de 60s no poll de status (mais folgado que os POSTs
    // porque a Meta pode demorar a computar o status_code de um vídeo grande).
    // Sem timeout, um poll pendurado travava o loop de retry até o kill de 480s.
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    const data = (await res.json()) as {
      status_code?: string;
      error?: { code: number; message: string };
    };

    if (!res.ok || data.error) {
      const code = data.error?.code ?? res.status;
      const msg = data.error?.message ?? `HTTP ${res.status}`;
      throwClassifiedError(code, msg, {
        endpoint: "container_status",
        containerId,
      });
    }

    return data.status_code ?? "UNKNOWN";
  }
}
