// src/publish/threads-client.ts
//
// Publicação no THREADS (v4.2 — M-26). API oficial da Meta para Threads:
// mesmo padrão container→publish do Instagram, host graph.threads.net.
//   1. POST /{threads-user-id}/threads        (cria o container)
//   2. POST /{threads-user-id}/threads_publish (publica)
// Texto ≤ 500 chars; suporta TEXT, IMAGE, VIDEO e CAROUSEL (mín. 2; teto
// PRÁTICO de 7 — ver THREADS_CAROUSEL_MAX; a API aceitaria 20).
//
// O accessToken NUNCA é logado.

import {
  throwClassifiedError,
  isMediaNotReadyMetaError,
  getMetaErrorCode,
} from "./error-classifier.js";

const THREADS_API_BASE = "https://graph.threads.net/v1.0";

/**
 * Teto PRÁTICO de imagens no carrossel do Threads. A API aceita até 20, mas
 * acima de ~7 alguns apps do Threads não exibem o carrossel completo (alguns
 * seguidores veem o post cortado) — observação do fundador em posts reais.
 * Limitamos a 7 para garantir que TODO mundo veja o carrossel inteiro.
 */
const THREADS_CAROUSEL_MAX = 7;

/** Threads corta em 500 chars — trunca preservando palavras + reticências. */
export function fitThreadsText(text: string, max = 500): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max - 1).trimEnd()}…`;
}

/**
 * Monta uma legenda NATIVA do Threads — text-first, ENXUTA (observação do
 * fundador: no Threads a maioria são frases curtas; legendas menores que no IG).
 * O carrossel/reel/imagem carrega o conteúdo, então a legenda fica com o HOOK
 * (1º parágrafo) + a CTA (último parágrafo, se distinto), sem o miolo que
 * duplica os slides e SEM o bloco de hashtags do IG (que no Threads fica
 * spammy). PRESERVA links reais encontrados na legenda (regra de CTA: links
 * verdadeiros vão na legenda). Teto final de 500 chars (fitThreadsText). PURA.
 */
export function buildThreadsCaption(
  caption: string | null,
  hashtags: string | null
): string {
  const raw = (caption ?? "").trim();
  if (!raw) {
    // Sem legenda: usa as hashtags só como último recurso (raro).
    return fitThreadsText((hashtags ?? "").trim());
  }
  const paras = raw
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const hook = paras[0] ?? raw;
  const cta = paras.length > 1 ? paras[paras.length - 1] : "";
  const parts = [hook];
  if (cta && cta !== hook) parts.push(cta);
  // Garante que nenhum LINK real se perca (pode estar no miolo que cortamos).
  const links = raw.match(/https?:\/\/\S+/g) ?? [];
  for (const link of links) {
    if (!parts.some((p) => p.includes(link))) parts.push(link);
  }
  return fitThreadsText(parts.join("\n\n"));
}

export class ThreadsApiClient {
  /**
   * Fase 15 (M-273; RB23, RB54) — pedir o rótulo "AI info" do Threads
   * (`is_made_with_ai=true`) no container. Ligado pelo chamador só em post com
   * avatar de IA e com a flag `AI_LABEL_API` ligada.
   */
  private aiLabel = false;
  /** true = aceito; false = recusado e o post saiu sem; null = nada a enviar. */
  aiLabelSent: boolean | null = null;

  constructor(
    private threadsUserId: string,
    private accessToken: string
  ) {}

  /** Fase 15 (M-273) — liga/desliga o rótulo de IA nos próximos containers. */
  setAiLabel(on: boolean): void {
    this.aiLabel = on;
    this.aiLabelSent = null;
  }

  /** Post de texto puro. */
  async publishText(text: string): Promise<string> {
    const containerId = await this.createLabeledContainer({
      media_type: "TEXT",
      text: fitThreadsText(text),
    });
    return this.publishContainer(containerId);
  }

  /**
   * P-0009/T-02 (Playbook §8.18.7, RB45, LG08) — o texto do produtor sai
   * INTEIRO: sem fitThreadsText (que corta o fim com "…" e apagaria a última
   * linha "Feito por IA. Avisado. Com fonte."). Acima de 500 caracteres, lança
   * e nada sai (a conferência já remonta ou bloqueia antes).
   */
  async publishTextExato(text: string): Promise<string> {
    if (text.length > 500) {
      throw new Error(`Threads: texto do produtor com ${text.length} caracteres (teto 500); não publicado`);
    }
    const containerId = await this.createContainer({ media_type: "TEXT", text });
    return this.publishContainer(containerId);
  }

  /**
   * P-0009/T-02 (RB45) — a resposta do próprio perfil ao post: container TEXT
   * com reply_to_id. Best-effort no chamador (falha não muda o post).
   */
  async publishReply(text: string, replyToId: string): Promise<string> {
    const containerId = await this.createContainer({
      media_type: "TEXT",
      text: fitThreadsText(text),
      reply_to_id: replyToId,
    });
    return this.publishContainer(containerId);
  }

  /** Post com UMA imagem + texto. */
  async publishImage(imageUrl: string, text: string): Promise<string> {
    const containerId = await this.createLabeledContainer({
      media_type: "IMAGE",
      image_url: imageUrl,
      text: fitThreadsText(text),
    });
    return this.publishContainer(containerId);
  }

  /** Post com vídeo + texto (processamento assíncrono → poll de status). */
  async publishVideo(videoUrl: string, text: string): Promise<string> {
    const containerId = await this.createLabeledContainer({
      media_type: "VIDEO",
      video_url: videoUrl,
      text: fitThreadsText(text),
    });
    await this.waitContainerReady(containerId);
    return this.publishContainer(containerId);
  }

  /**
   * Post em CARROSSEL (2–20 imagens) + texto. O Threads suporta carrossel NATIVO
   * no MESMO padrão container→publish do Instagram:
   *   1. cria 1 item-container por imagem (is_carousel_item=true)
   *   2. cria o container CAROUSEL com children=<ids> + texto
   *   3. publica (creation_id = id do container CAROUSEL)
   * A rede aceita até 20 itens, mas limitamos a THREADS_CAROUSEL_MAX (7) para
   * que o carrossel apareça COMPLETO para todos os seguidores (acima disso
   * alguns apps cortam). O texto segue o teto de 500 chars.
   * Antes desta função o dispatcher só mandava a CAPA — o carrossel se perdia.
   */
  async publishCarousel(imageUrls: string[], text: string): Promise<string> {
    if (imageUrls.length < 2) {
      throw new Error("Threads: carrossel precisa de pelo menos 2 imagens");
    }
    if (imageUrls.length > THREADS_CAROUSEL_MAX) {
      // Transparência: registramos quando descartamos slides (acima de 7 alguns
      // apps do Threads cortam o carrossel). NÃO logamos URLs.
      console.warn(
        `[threads] carrossel com ${imageUrls.length} imagens → truncado para ${THREADS_CAROUSEL_MAX}`
      );
    }
    // 1. item-containers (sem texto — a legenda vai só no container pai). Teto
    // de 7 imagens (THREADS_CAROUSEL_MAX) para não cortar o carrossel.
    const childIds: string[] = [];
    for (const imageUrl of imageUrls.slice(0, THREADS_CAROUSEL_MAX)) {
      const childId = await this.createContainer({
        media_type: "IMAGE",
        image_url: imageUrl,
        is_carousel_item: "true",
      });
      childIds.push(childId);
    }
    // M-176b — AGUARDAR cada item ficar FINISHED antes de criar o pai. A
    // premissa antiga ("imagem processa síncrono, dispensa wait") era FALSA:
    // o histórico real mostrou o carrossel→Threads falhando com [100]
    // "Invalid parameter" desde 30/06 (8 falhas, 2 sucessos) — o container
    // PAI era criado com children ainda processando; quanto mais/maiores as
    // imagens, mais certa a falha (6 imgs passava às vezes, 7+ nunca). O
    // poll retorna na hora quando o item já está pronto (custo zero no caso
    // rápido).
    for (const childId of childIds) {
      await this.waitContainerReady(childId, 3_000);
    }
    // 2. container CAROUSEL agregando os filhos (ordem = ordem do CSV) + legenda.
    // Fase 15 — o rótulo de IA vai SÓ no pai (no item dá erro; RB54).
    const carouselId = await this.createLabeledContainer({
      media_type: "CAROUSEL",
      children: childIds.join(","),
      text: fitThreadsText(text),
    });
    // 3. publica (publishContainer já retenta a corrida de indexação — M-85).
    return this.publishContainer(carouselId);
  }

  // --- privados ---

  /**
   * Fase 15 (M-273) — cria o container pedindo o rótulo de IA quando ligado.
   * PLANO B: recusa com [100] (depois das retentativas do M-176) → cria de
   * novo SEM o campo e registra `aiLabelSent = false`; o chamador avisa o
   * dono. O campo vem do changelog da Meta citado por bibliotecas de
   * terceiros (a página oficial não foi aberta em 04/12/2026) — daí o plano B.
   */
  private async createLabeledContainer(
    params: Record<string, string>
  ): Promise<string> {
    if (!this.aiLabel) return this.createContainer(params);
    try {
      const id = await this.createContainer({
        ...params,
        is_made_with_ai: "true",
      });
      this.aiLabelSent = true;
      return id;
    } catch (err) {
      if (getMetaErrorCode(err) !== 100) throw err;
      console.warn(
        "[threads] M-273: container recusado com o rótulo de IA [100] — criando sem o campo"
      );
      this.aiLabelSent = false;
      return this.createContainer(params);
    }
  }

  private async createContainer(
    params: Record<string, string>
  ): Promise<string> {
    // M-176 — retry in-place nos engasgos PONTUAIS da criação de container.
    // Caso real (22/07): carrossel falhou "[100] Invalid parameter" na 1ª
    // tentativa com as MESMAS imagens que IG/FB aceitaram — instabilidade da
    // Meta, não parâmetro errado. 1/2 = unknown/service; 100 entra porque o
    // Threads o emite transitoriamente em containers (custo de um 100 real:
    // ~15s de espera extra antes do erro definitivo).
    const TRANSIENT_CREATE_CODES = new Set([1, 2, 100]);
    const MAX_TRIES = 3;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.createContainerOnce(params);
      } catch (err) {
        const code = getMetaErrorCode(err) ?? -1;
        if (TRANSIENT_CREATE_CODES.has(code) && attempt < MAX_TRIES) {
          console.warn(
            `[threads] M-176: container falhou com [${code}] (tentativa ${attempt}) — retentando`
          );
          await new Promise((r) => setTimeout(r, 5_000 * attempt));
          continue;
        }
        throw err;
      }
    }
  }

  private async createContainerOnce(
    params: Record<string, string>
  ): Promise<string> {
    const body = new URLSearchParams({
      ...params,
      access_token: this.accessToken,
    });
    const res = await fetch(`${THREADS_API_BASE}/${this.threadsUserId}/threads`, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json()) as {
      id?: string;
      error?: { code?: number; message?: string };
    };
    if (!res.ok || data.error || !data.id) {
      throwClassifiedError(
        data.error?.code ?? res.status,
        data.error?.message ?? `HTTP ${res.status}`,
        { endpoint: "threads_container" }
      );
    }
    return data.id!;
  }

  // M-176b — pollMs parametrizado: vídeo processa em segundos~minutos (15s);
  // item de IMAGEM do carrossel processa em segundos (3s). O 1º check roda
  // ANTES de qualquer sleep — item já pronto custa 1 GET e zero espera.
  private async waitContainerReady(
    containerId: string,
    pollMs = 15_000
  ): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await fetch(
        `${THREADS_API_BASE}/${containerId}?fields=status&access_token=${encodeURIComponent(this.accessToken)}`,
        { signal: AbortSignal.timeout(15_000) }
      );
      const data = (await res.json()) as {
        status?: string;
        error?: { code?: number; message?: string };
      };
      if (data.error) {
        throwClassifiedError(
          data.error.code ?? res.status,
          data.error.message ?? "erro no status do container",
          { endpoint: "threads_container_status" }
        );
      }
      if (data.status === "FINISHED") return;
      if (data.status === "ERROR" || data.status === "EXPIRED") {
        throw new Error(`Threads: container falhou (${data.status})`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error("Threads: timeout aguardando processamento do container");
  }

  /**
   * M-85 — publica o container com RETRY na corrida de propagação. O Threads
   * pode devolver o container id antes de ele ficar consultável pelo
   * /threads_publish (erro 24 "resource does not exist"). É a MESMA solução do
   * publishReel do IG (#601/#9007): retenta o MESMO container com backoff em vez
   * de deixar o Trigger.dev re-criar outro. publishText/publishImage/
   * publishCarousel passam todos por aqui → cobertos numa só mudança.
   */
  private async publishContainer(containerId: string): Promise<string> {
    const MAX_TRIES = 5;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.publishContainerOnce(containerId);
      } catch (err) {
        const code = getMetaErrorCode(err) ?? -1;
        if (isMediaNotReadyMetaError(code) && attempt < MAX_TRIES) {
          // backoff: 8s, 16s, 24s, 32s (teto 40s) — container indexa em segundos.
          await new Promise((r) =>
            setTimeout(r, Math.min(8_000 * attempt, 40_000))
          );
          continue;
        }
        throw err;
      }
    }
  }

  private async publishContainerOnce(containerId: string): Promise<string> {
    const body = new URLSearchParams({
      creation_id: containerId,
      access_token: this.accessToken,
    });
    const res = await fetch(
      `${THREADS_API_BASE}/${this.threadsUserId}/threads_publish`,
      { method: "POST", body, signal: AbortSignal.timeout(30_000) }
    );
    const data = (await res.json()) as {
      id?: string;
      error?: { code?: number; message?: string };
    };
    if (!res.ok || data.error || !data.id) {
      throwClassifiedError(
        data.error?.code ?? res.status,
        data.error?.message ?? `HTTP ${res.status}`,
        { endpoint: "threads_publish" }
      );
    }
    return data.id!;
  }
}
