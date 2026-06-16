// src/publish/instagram-profile.ts
//
// W-28 — Busca o perfil público (nome, @username, foto) de uma conta IG
// Business via Graph API, para o card "fio" (estilo tweet). TUDO best-effort:
// qualquer falha (sem token, conta não conectada, rede) retorna null/undefined
// e o renderer cai no monograma de iniciais — nunca derruba a geração.
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { META_GRAPH_BASE } from "./meta-api-version.js";

export interface InstagramProfile {
  name?: string;
  username?: string;
  profilePictureUrl?: string;
}

const TIMEOUT_MS = 10_000;
// Foto de perfil é pequena (geralmente < 1 MB). Teto anti-abuso para o caso de
// uma resposta de CDN corrompida/adulterada não estourar memória/disco.
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/**
 * GET /{ig-user-id}?fields=name,username,profile_picture_url
 * Retorna null em QUALQUER falha (chamador cai para o monograma).
 */
export async function fetchInstagramProfile(
  igUserId: string,
  accessToken: string
): Promise<InstagramProfile | null> {
  try {
    const url =
      `${META_GRAPH_BASE}/${encodeURIComponent(igUserId)}` +
      `?fields=name,username,profile_picture_url` +
      `&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      username?: string;
      profile_picture_url?: string;
      error?: unknown;
    };
    if (data.error) return null;
    return {
      name: data.name,
      username: data.username,
      profilePictureUrl: data.profile_picture_url,
    };
  } catch {
    return null;
  }
}

/**
 * Baixa a foto de perfil para um arquivo temporário e retorna o caminho.
 * undefined em qualquer falha (chamador cai para o monograma).
 */
export async function downloadAvatarToTemp(
  url: string
): Promise<string | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return undefined;
    // Rejeita payloads absurdos (header declarado OU bytes reais acima do teto).
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_AVATAR_BYTES) return undefined;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES) return undefined;
    const filePath = join(tmpdir(), `ig-avatar-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch {
    return undefined;
  }
}
