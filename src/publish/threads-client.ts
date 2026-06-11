// src/publish/threads-client.ts
//
// Publicação no THREADS (v4.2 — M-26). API oficial da Meta para Threads:
// mesmo padrão container→publish do Instagram, host graph.threads.net.
//   1. POST /{threads-user-id}/threads        (cria o container)
//   2. POST /{threads-user-id}/threads_publish (publica)
// Texto ≤ 500 chars; suporta TEXT, IMAGE e VIDEO.
//
// O accessToken NUNCA é logado.

import { throwClassifiedError } from "./error-classifier.js";

const THREADS_API_BASE = "https://graph.threads.net/v1.0";

/** Threads corta em 500 chars — trunca preservando palavras + reticências. */
export function fitThreadsText(text: string, max = 500): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max - 1).trimEnd()}…`;
}

export class ThreadsApiClient {
  constructor(
    private threadsUserId: string,
    private accessToken: string
  ) {}

  /** Post de texto puro. */
  async publishText(text: string): Promise<string> {
    const containerId = await this.createContainer({
      media_type: "TEXT",
      text: fitThreadsText(text),
    });
    return this.publishContainer(containerId);
  }

  /** Post com UMA imagem + texto. */
  async publishImage(imageUrl: string, text: string): Promise<string> {
    const containerId = await this.createContainer({
      media_type: "IMAGE",
      image_url: imageUrl,
      text: fitThreadsText(text),
    });
    return this.publishContainer(containerId);
  }

  /** Post com vídeo + texto (processamento assíncrono → poll de status). */
  async publishVideo(videoUrl: string, text: string): Promise<string> {
    const containerId = await this.createContainer({
      media_type: "VIDEO",
      video_url: videoUrl,
      text: fitThreadsText(text),
    });
    await this.waitContainerReady(containerId);
    return this.publishContainer(containerId);
  }

  // --- privados ---

  private async createContainer(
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

  private async waitContainerReady(containerId: string): Promise<void> {
    // Vídeo processa em segundos~minutos; poll simples com teto.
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
        throw new Error(`Threads: container de vídeo falhou (${data.status})`);
      }
      await new Promise((r) => setTimeout(r, 15_000));
    }
    throw new Error("Threads: timeout aguardando processamento do vídeo");
  }

  private async publishContainer(containerId: string): Promise<string> {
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
