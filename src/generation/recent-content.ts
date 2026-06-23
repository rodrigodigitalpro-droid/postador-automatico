// src/generation/recent-content.ts
//
// ANTI-REPETIÇÃO DE TÓPICO — alimenta o gerador com os ganchos/temas dos posts
// RECENTES da conta + instrução de NÃO repetir tema/gancho/ferramenta. Fecha a
// lacuna do anti-repetição que só cobria MÍDIA (media_usage, M-39) e FORMATO
// (recentFormats): agora o CONTEÚDO também não se repete → autoral e diverso.
//
// Filosofia de falha: NUNCA derruba a geração. Banco indisponível → loader
// retorna [] e o resumo vira "" (gera como antes). db/schema são LAZY (mantêm o
// resumo puro testável sem DATABASE_URL); os operadores drizzle são PUROS →
// import estático (mesmo padrão do media-usage; lazy quebrava os tipos).

import { eq, desc } from "drizzle-orm";

export interface RecentContentItem {
  caption: string | null;
  pillar: string | null;
  format: string;
}

/** Quantos posts recentes considerar por padrão. */
export const RECENT_CONTENT_LIMIT = 10;

/** Extrai o "gancho" (1ª linha não-vazia da legenda), encurtado. PURA. */
function hookOf(caption: string | null): string {
  const hook =
    (caption ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return hook.length > 90 ? `${hook.slice(0, 88).trimEnd()}…` : hook;
}

/**
 * Monta o bloco <recent_content> p/ o systemPrompt: lista (formato + pilar +
 * gancho) dos posts recentes e MANDA não repetir tema/gancho/ferramenta. Retorna
 * "" quando não há histórico (sem ruído no prompt). PURA.
 */
export function summarizeRecentContentForPrompt(
  items: RecentContentItem[]
): string {
  const lines = items
    .map((it) => {
      const hook = hookOf(it.caption);
      if (!hook) return null;
      const tag = it.pillar ? ` [${it.pillar}]` : "";
      return `- (${it.format})${tag} ${hook}`;
    })
    .filter((l): l is string => l !== null);

  if (lines.length === 0) return "";

  return [
    "<recent_content>",
    "Os posts MAIS RECENTES desta conta (formato · pilar · gancho):",
    ...lines,
    "",
    "REGRA DE DIVERSIDADE (obrigatória): NÃO repita estes temas, ganchos, ferramentas citadas ou estruturas. Traga um ângulo NOVO, autoral e específico. Se o assunto for próximo de algum acima, ataque por um RECORTE/insight claramente diferente. Conteúdo repetido NÃO é aceitável.",
    "</recent_content>",
  ].join("\n");
}

/**
 * Carrega os últimos N posts da conta (gancho/pilar/formato) para a
 * anti-repetição. Import do db LAZY; [] em qualquer falha (nunca bloqueia).
 */
export async function loadRecentContent(
  socialAccountId: string,
  limit = RECENT_CONTENT_LIMIT
): Promise<RecentContentItem[]> {
  try {
    const { db } = await import("../db/client.js");
    const { publications } = await import("../db/schema.js");
    const rows = await db
      .select({
        caption: publications.caption,
        pillar: publications.pillar,
        format: publications.format,
      })
      .from(publications)
      .where(eq(publications.socialAccountId, socialAccountId))
      .orderBy(desc(publications.createdAt))
      .limit(limit);
    return rows;
  } catch {
    return [];
  }
}
