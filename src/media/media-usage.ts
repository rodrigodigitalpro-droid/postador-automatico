// src/media/media-usage.ts
//
// MEMÓRIA ANTI-REPETIÇÃO DE CENAS (M-39)
//
// Registra cada asset visual usado (foto/clipe do banco de imagens) e
// devolve o conjunto de "usados recentes" para os fetchers EXCLUÍREM da
// seleção — o perfil não repete as mesmas cenas semana após semana.
//
// FILOSOFIA DE FALHA: este módulo NUNCA pode derrubar a geração de mídia.
// Banco indisponível → getRecentlyUsed retorna conjunto vazio e
// recordUsage vira no-op (a seleção segue, no pior caso com repetição).
// Import do db é LAZY (mesmo padrão do market-intel) para manter os
// módulos puros testáveis sem DATABASE_URL.

import { randomUUID } from "node:crypto";
// Operadores são funções puras — import estático não toca em DATABASE_URL
// (só o client/schema são lazy).
import { and, eq, gte } from "drizzle-orm";

export type MediaProvider =
  | "pixabay-photo"
  | "pixabay-video"
  | "music-library"
  // M-105 — foto de stock do Pexels (2ª fonte grátis do carrossel).
  | "pexels-photo";

/** Janela padrão de exclusão: cena usada não volta por N dias. */
export const REUSE_WINDOW_DAYS = 45;

/** IDs de assets usados na janela (Set vazio em qualquer falha). */
export async function getRecentlyUsed(
  provider: MediaProvider,
  windowDays = REUSE_WINDOW_DAYS
): Promise<Set<string>> {
  try {
    const { db } = await import("../db/client.js");
    const { mediaUsage } = await import("../db/schema.js");
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    const rows = await db
      .select({ assetId: mediaUsage.assetId })
      .from(mediaUsage)
      .where(and(eq(mediaUsage.provider, provider), gte(mediaUsage.usedAt, since)));
    return new Set(rows.map((r) => r.assetId));
  } catch {
    return new Set();
  }
}

/** Registra o uso de um asset. No-op silencioso em falha. */
export async function recordUsage(
  provider: MediaProvider,
  assetId: string,
  niche?: string
): Promise<void> {
  try {
    const { db } = await import("../db/client.js");
    const { mediaUsage } = await import("../db/schema.js");
    await db.insert(mediaUsage).values({
      id: randomUUID(),
      provider,
      assetId,
      niche: niche ?? null,
    });
  } catch {
    /* nunca bloqueia a geração */
  }
}
