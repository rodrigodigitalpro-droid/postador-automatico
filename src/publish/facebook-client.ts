// src/publish/facebook-client.ts
//
// M-175 — PUBLICADOR DA PÁGINA DO FACEBOOK vinculada ao Instagram.
//
// PORQUÊ: a Meta NÃO cruza posts publicados via API pro Facebook — o
// "Compartilhar no Facebook" é recurso exclusivo do app oficial do IG
// (queixa real do fundador, 22/07: vínculo + publicações cruzadas todos
// configurados e NADA chegava na Página). A rede 'facebook' publica DIRETO
// na Página via Graph API.
//
// TOKEN: o mesmo User token da conexão do Instagram (o OAuth do IG é um
// login Facebook) — daqui derivamos o PAGE token via GET /me/accounts,
// casando a Página pela instagram_business_account (determinístico, nunca
// "a primeira da lista" quando há vínculo). Exige o escopo
// pages_manage_posts (adicionado no OAuth junto deste módulo — tokens
// antigos precisam RECONECTAR o Instagram no painel).
//
// Formatos: foto (POST /photos), multi-foto (photos published=false +
// /feed attached_media) e Reel de Página (video_reels em 3 fases com
// file_url — sem download local); reel recusado (ex.: >90s) cai pro post
// de vídeo comum (/videos) como fallback best-effort.
//
// Tokens NUNCA são logados. Timeouts em todos os fetches (padrão AUD-F2).
import { META_GRAPH_BASE, META_API_VERSION } from "./meta-api-version.js";

interface GraphError {
  error?: { code?: number; message?: string };
}

function graphMessage(data: GraphError, fallback: string): string {
  return data.error?.message
    ? `${data.error.message} (code ${data.error.code ?? "?"})`
    : fallback;
}

export interface ResolvedFacebookPage {
  pageId: string;
  pageName: string;
  /** Page Access Token (derivado do User token — NUNCA logar). */
  pageToken: string;
}

/**
 * Resolve a Página do usuário VINCULADA à conta IG dada, com o Page token.
 * Critério: instagram_business_account.id === igUserId (determinístico).
 * Fallback: usuário com UMA única Página → usa ela (log explica). null =
 * nenhuma Página encontrada (o caller falha o alvo com motivo legível).
 */
export async function resolveFacebookPage(
  userToken: string,
  igUserId: string
): Promise<ResolvedFacebookPage | null> {
  const url =
    `${META_GRAPH_BASE}/me/accounts` +
    `?fields=id,name,access_token,instagram_business_account&limit=100` +
    `&access_token=${encodeURIComponent(userToken)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const data = (await res.json()) as GraphError & {
    data?: Array<{
      id?: string;
      name?: string;
      access_token?: string;
      instagram_business_account?: { id?: string };
    }>;
  };
  if (!res.ok || data.error) {
    throw new Error(
      graphMessage(
        data,
        `GET /me/accounts falhou (HTTP ${res.status})`
      )
    );
  }
  const pages = (data.data ?? []).filter((p) => p.id && p.access_token);
  const linked = pages.find(
    (p) => p.instagram_business_account?.id === igUserId
  );
  const chosen =
    linked ?? (pages.length === 1 ? pages[0] : undefined);
  if (!chosen) return null;
  if (!linked && pages.length === 1) {
    console.log(
      `[facebook-client] M-175: nenhuma Página com vínculo IG explícito — usando a única Página da conta ("${chosen.name}")`
    );
  }
  return {
    pageId: chosen.id!,
    pageName: chosen.name ?? "",
    pageToken: chosen.access_token!,
  };
}

/** Foto única na Página. Retorna o id do post/foto. */
export async function publishPagePhoto(
  page: ResolvedFacebookPage,
  imageUrl: string,
  caption: string
): Promise<string> {
  const res = await fetch(`${META_GRAPH_BASE}/${page.pageId}/photos`, {
    method: "POST",
    body: new URLSearchParams({
      url: imageUrl,
      caption,
      access_token: page.pageToken,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json()) as GraphError & {
    id?: string;
    post_id?: string;
  };
  if (!res.ok || data.error || !(data.post_id ?? data.id)) {
    throw new Error(graphMessage(data, `foto na Página falhou (HTTP ${res.status})`));
  }
  return data.post_id ?? data.id!;
}

/**
 * Carrossel (multi-foto) na Página: cada imagem sobe unpublished e o post
 * do feed as anexa via attached_media.
 */
export async function publishPageCarousel(
  page: ResolvedFacebookPage,
  imageUrls: string[],
  caption: string
): Promise<string> {
  const mediaIds: string[] = [];
  for (const url of imageUrls) {
    const res = await fetch(`${META_GRAPH_BASE}/${page.pageId}/photos`, {
      method: "POST",
      body: new URLSearchParams({
        url,
        published: "false",
        access_token: page.pageToken,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = (await res.json()) as GraphError & { id?: string };
    if (!res.ok || data.error || !data.id) {
      throw new Error(
        graphMessage(data, `upload de foto do carrossel falhou (HTTP ${res.status})`)
      );
    }
    mediaIds.push(data.id);
  }
  const res = await fetch(`${META_GRAPH_BASE}/${page.pageId}/feed`, {
    method: "POST",
    body: new URLSearchParams({
      message: caption,
      attached_media: JSON.stringify(
        mediaIds.map((id) => ({ media_fbid: id }))
      ),
      access_token: page.pageToken,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json()) as GraphError & { id?: string };
  if (!res.ok || data.error || !data.id) {
    throw new Error(
      graphMessage(data, `post do carrossel na Página falhou (HTTP ${res.status})`)
    );
  }
  return data.id;
}

/**
 * Reel de Página (3 fases: START → upload por file_url → FINISH). O vídeo
 * já está hospedado (R2 público) — o header file_url evita download local.
 * Reel recusado (duração >90s, formato) → FALLBACK pro post de vídeo comum
 * (/videos), best-effort com log; o post nunca deixa de sair por ser longo.
 */
export async function publishPageReel(
  page: ResolvedFacebookPage,
  videoUrl: string,
  description: string
): Promise<string> {
  try {
    // START
    const startRes = await fetch(
      `${META_GRAPH_BASE}/${page.pageId}/video_reels`,
      {
        method: "POST",
        body: new URLSearchParams({
          upload_phase: "start",
          access_token: page.pageToken,
        }),
        signal: AbortSignal.timeout(30_000),
      }
    );
    const start = (await startRes.json()) as GraphError & {
      video_id?: string;
      upload_url?: string;
    };
    if (!startRes.ok || start.error || !start.video_id) {
      throw new Error(graphMessage(start, `START do reel falhou (HTTP ${startRes.status})`));
    }

    // UPLOAD por file_url (o servidor da Meta baixa do R2 — nada local).
    const upRes = await fetch(
      `https://rupload.facebook.com/video-upload/${META_API_VERSION}/${start.video_id}`,
      {
        method: "POST",
        headers: {
          Authorization: `OAuth ${page.pageToken}`,
          file_url: videoUrl,
        },
        signal: AbortSignal.timeout(120_000),
      }
    );
    const up = (await upRes.json()) as GraphError & { success?: boolean };
    if (!upRes.ok || up.error || up.success !== true) {
      throw new Error(graphMessage(up, `upload do reel falhou (HTTP ${upRes.status})`));
    }

    // FINISH + publicar
    const finRes = await fetch(
      `${META_GRAPH_BASE}/${page.pageId}/video_reels`,
      {
        method: "POST",
        body: new URLSearchParams({
          upload_phase: "finish",
          video_id: start.video_id,
          video_state: "PUBLISHED",
          description,
          access_token: page.pageToken,
        }),
        signal: AbortSignal.timeout(60_000),
      }
    );
    const fin = (await finRes.json()) as GraphError & { success?: boolean };
    if (!finRes.ok || fin.error) {
      throw new Error(graphMessage(fin, `FINISH do reel falhou (HTTP ${finRes.status})`));
    }
    return start.video_id;
  } catch (err) {
    // FALLBACK — vídeo comum da Página (reel tem teto de 90s; nosso tweet-reel
    // vai até 300s — M-164). O post sai como vídeo, nunca deixa de sair.
    console.warn(
      `[facebook-client] M-175: reel de Página falhou (${
        err instanceof Error ? err.message : String(err)
      }) — publicando como VÍDEO comum da Página`
    );
    const res = await fetch(`${META_GRAPH_BASE}/${page.pageId}/videos`, {
      method: "POST",
      body: new URLSearchParams({
        file_url: videoUrl,
        description,
        access_token: page.pageToken,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const data = (await res.json()) as GraphError & { id?: string };
    if (!res.ok || data.error || !data.id) {
      throw new Error(
        graphMessage(data, `vídeo na Página falhou (HTTP ${res.status})`)
      );
    }
    return data.id;
  }
}
