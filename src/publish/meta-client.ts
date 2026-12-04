import { AbortTaskRunError, retry } from "@trigger.dev/sdk";
import {
  throwClassifiedError,
  isFatalContainerStatus,
  isMediaNotReadyMetaError,
  getMetaErrorCode,
} from "./error-classifier.js";
import { META_GRAPH_BASE } from "./meta-api-version.js";

const META_API_BASE = META_GRAPH_BASE;

/**
 * M-217 — o POST de media_publish falhou SEM código de erro da Meta (timeout,
 * abort, resposta não-JSON, 5xx sem corpo de erro). É o único ponto do fluxo
 * em que "deu erro" NÃO significa "não publicou": a Meta pode ter publicado e
 * a resposta se perdeu no caminho. Republicar às cegas (container novo no
 * próximo ciclo) saía como post DUPLICADO. Quem captura NÃO pode deferir nem
 * retentar: marca o alvo como incerto e avisa o dono.
 */
export class UncertainPublishError extends Error {
  constructor(
    readonly containerId: string,
    readonly causa: unknown
  ) {
    const detalhe = causa instanceof Error ? causa.message : String(causa);
    super(
      `media_publish sem resposta confiável (container ${containerId}): ${detalhe}`
    );
    this.name = "UncertainPublishError";
  }
}

/**
 * M-217 — a Meta confirmou (status_code PUBLISHED) que o container saiu, mas o
 * id da mídia não foi achado na listagem recente. É SUCESSO: o chamador grava
 * o alvo como publicado sem id (platformMediaId null) e sinaliza o dono.
 */
export const MEDIA_ID_NAO_RECUPERADO = "";

/** M-217 — quantas vezes consultar o status do container no estado incerto. */
const UNCERTAIN_STATUS_CHECKS = 3;
/** M-217 — janela para casar a mídia recém-publicada na listagem (timestamp). */
const UNCERTAIN_MATCH_WINDOW_MS = 30 * 60 * 1000;
/** M-217 — prefixo da legenda usado para casar a mídia na listagem. */
const UNCERTAIN_CAPTION_PREFIX_CHARS = 40;

/** M-217 — o que o resolvedor do estado incerto sabe sobre a mídia. */
interface PublishHint {
  caption?: string;
  story?: boolean;
}

export class MetaApiClient {
  /**
   * Fase 15 (M-273; RB23, RB53) — pedir o rótulo de IA da Meta
   * (`is_ai_generated=true`) no container. Ligado pelo chamador só em post com
   * avatar de IA (`has_ai_avatar`) e com a flag `AI_LABEL_API` ligada.
   */
  private aiLabel = false;
  /**
   * Resultado do envio do rótulo no último container rotulável: true = foi
   * aceito; false = a Meta recusou o campo e o post saiu SEM ele (plano B);
   * null = não havia rótulo a enviar.
   */
  aiLabelSent: boolean | null = null;

  constructor(
    private igUserId: string,
    private accessToken: string
  ) {}

  /** Fase 15 (M-273) — liga/desliga o rótulo de IA nos próximos containers. */
  setAiLabel(on: boolean): void {
    this.aiLabel = on;
    this.aiLabelSent = null;
  }

  /**
   * Publica imagem única.
   * Step 1: POST /{ig-user-id}/media (image_url, caption)
   * Step 2: POST /{ig-user-id}/media_publish (creation_id)
   * M-171 — o publish espera o container ficar pronto (retry no 9007): caso
   * real 21/07, a Meta demorou a processar UMA imagem e o post saiu "2 de 3
   * redes" até o ciclo seguinte. Mesma paciência do reel (M-83).
   */
  async publishImage(imageUrl: string, caption: string): Promise<string> {
    const containerId = await this.createLabeledContainer({
      image_url: imageUrl,
      caption,
    });
    return this.publishContainerWhenReady(containerId, { caption });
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

    // Step 2: Criar container pai. Fase 15 — o rótulo de IA vai SÓ no pai
    // (nos filhos com is_carousel_item a Meta devolve erro; RB53).
    const carouselId = await this.createLabeledContainer({
      media_type: "CAROUSEL",
      children: childIds.join(","),
      caption,
    });

    // Step 3: Publicar (M-171 — com espera pro container ficar pronto; o pai
    // de carrossel também processa assíncrono e pode devolver 9007).
    return this.publishContainerWhenReady(carouselId, { caption });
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
    const containerId = await this.createLabeledContainer(containerParams);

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
    return this.publishContainerWhenReady(containerId, { caption });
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
    const containerId = await this.createLabeledContainer({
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

    return this.publishContainerWhenReady(containerId, { story: true });
  }

  // --- Métodos privados ---

  /**
   * Fase 15 (M-273) — cria o container pedindo o rótulo de IA quando ligado.
   * PLANO B: se a Meta recusar com [100] (parâmetro inválido), cria de novo
   * SEM o campo e registra `aiLabelSent = false` — o post não deixa de sair
   * por causa do rótulo; o selo na tela continua obrigatório (RB23) e o dono
   * é avisado pelo chamador. Qualquer outro erro propaga como antes.
   */
  private async createLabeledContainer(
    params: Record<string, string>
  ): Promise<string> {
    if (!this.aiLabel) return this.createMediaContainer(params);
    try {
      const id = await this.createMediaContainer({
        ...params,
        is_ai_generated: "true",
      });
      this.aiLabelSent = true;
      return id;
    } catch (err) {
      if (getMetaErrorCode(err) !== 100) throw err;
      console.warn(
        "[meta] M-273: container recusado com o rótulo de IA [100] — criando sem o campo"
      );
      this.aiLabelSent = false;
      return this.createMediaContainer(params);
    }
  }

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
   *
   * M-217 — falha SEM código Meta no POST (UncertainPublishError) não é
   * "não publicou": vai pro resolvedor, que pergunta à Meta pelo status do
   * MESMO container antes de qualquer outra coisa.
   */
  private async publishContainerWhenReady(
    containerId: string,
    hint: PublishHint
  ): Promise<string> {
    const MAX_PUBLISH_TRIES = 5;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.publishContainer(containerId);
      } catch (err) {
        if (err instanceof UncertainPublishError) {
          return this.resolveUncertainPublish(err, hint);
        }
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

  /**
   * M-217 — resolve o estado incerto de um media_publish consultando o status
   * do MESMO container (até 3 vezes):
   *   • PUBLISHED → saiu. Recupera o id na listagem recente (legenda +
   *     timestamp); não achou → sucesso sem id (MEDIA_ID_NAO_RECUPERADO).
   *   • FINISHED  → o container está pronto e NÃO foi consumido: tenta o
   *     media_publish de novo com ESTE container, uma única vez (nunca cria
   *     container novo — é isso que gerava a duplicata).
   *   • qualquer outra coisa / status indisponível → propaga o
   *     UncertainPublishError (o publish-approved marca incerto e avisa).
   */
  private async resolveUncertainPublish(
    original: UncertainPublishError,
    hint: PublishHint
  ): Promise<string> {
    const { containerId } = original;
    for (let check = 1; check <= UNCERTAIN_STATUS_CHECKS; check++) {
      let status: string | null = null;
      try {
        status = await this.checkContainerStatus(containerId);
      } catch {
        status = null; // indisponível — tenta de novo
      }
      if (status === "PUBLISHED") {
        return (await this.findRecentMediaId(hint)) ?? MEDIA_ID_NAO_RECUPERADO;
      }
      if (status === "FINISHED") {
        // Uma tentativa só. Erro com código Meta propaga como veio (a Meta
        // RECUSOU: comprovadamente não publicou); nova falha sem código
        // propaga como incerta.
        return this.publishContainer(containerId);
      }
      if (check < UNCERTAIN_STATUS_CHECKS) {
        await new Promise((r) => setTimeout(r, 5000 * check));
      }
    }
    throw original;
  }

  /**
   * M-217 — procura o id da mídia recém-publicada na listagem da conta (feed
   * ou stories), casando prefixo da legenda + timestamp recente. Best-effort:
   * qualquer falha → null (o post saiu; só o id fica sem gravar).
   */
  private async findRecentMediaId(hint: PublishHint): Promise<string | null> {
    const edge = hint.story ? "stories" : "media";
    const url = `${META_API_BASE}/${this.igUserId}/${edge}?fields=id,caption,timestamp&limit=5&access_token=${this.accessToken}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        data?: Array<{ id?: string; caption?: string; timestamp?: string }>;
      };
      const agora = Date.now();
      const recentes = (data.data ?? []).filter((m) => {
        const ts = m.timestamp ? Date.parse(m.timestamp) : NaN;
        return (
          typeof m.id === "string" &&
          Number.isFinite(ts) &&
          agora - ts <= UNCERTAIN_MATCH_WINDOW_MS
        );
      });
      const prefixo = (hint.caption ?? "")
        .trim()
        .slice(0, UNCERTAIN_CAPTION_PREFIX_CHARS);
      if (prefixo) {
        const achou = recentes.find((m) =>
          (m.caption ?? "").trim().startsWith(prefixo)
        );
        return achou?.id ?? null;
      }
      // Story não tem legenda: só aceita quando há UM candidato recente
      // (dois Stories na janela = ambíguo; melhor sem id que id errado).
      return recentes.length === 1 ? recentes[0].id! : null;
    } catch {
      return null;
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

    // M-217 — daqui até ter o corpo JSON, QUALQUER exceção (timeout, abort,
    // resposta não-JSON) é estado incerto: o POST pode ter chegado à Meta.
    let res: Response;
    let data: { id?: string; error?: { code: number; message: string } };
    try {
      res = await fetch(url, {
        method: "POST",
        body,
        // AUD-F2 — timeout de 30s na publicação do container. Mesma razão do
        // createMediaContainer: uma chamada pendurada consumia o run de 480s.
        signal: AbortSignal.timeout(30_000),
      });
      data = (await res.json()) as typeof data;
    } catch (err) {
      throw new UncertainPublishError(containerId, err);
    }

    // M-217 — 5xx sem código de erro da Meta no corpo: idem (o servidor
    // falhou sem dizer se publicou).
    if (!res.ok && !data.error && res.status >= 500) {
      throw new UncertainPublishError(containerId, `HTTP ${res.status}`);
    }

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
