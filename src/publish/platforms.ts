// src/publish/platforms.ts
//
// REGISTRO DE PLATAFORMAS (v4.2 multiplataforma)
//
// Fonte única sobre quais redes existem, o que cada uma aceita e como o
// usuário pode habilitá-las. Consumido pelo motor (fan-out de publicação)
// e pelo web (seletor na aprovação + página de conexões).

export const SUPPORTED_PLATFORMS = [
  "instagram",
  // M-175 — Página do Facebook VINCULADA ao Instagram. A Meta NÃO cruza posts
  // publicados via API pro Facebook (o "Compartilhar no Facebook" é recurso do
  // app oficial) — queixa real do fundador com o vínculo todo configurado e
  // nada chegando na Página. A rede publica DIRETO na Página via Graph API,
  // derivando o Page token do MESMO token da conta IG (sem OAuth separado).
  "facebook",
  // M-199 — STORY do Instagram. É uma REDE separada de propósito, não uma flag
  // do post: a tabela publication_targets tem índice único (publicationId,
  // platform), então feed e story precisam de chaves distintas pra coexistirem
  // na mesma publicação — e assim cada um falha, retenta e reporta sozinho.
  // Usa a MESMA conta e o MESMO token do Instagram (padrão do M-175).
  "instagram_story",
  "threads",
  "youtube",
  "tiktok",
  "linkedin",
  "kwai",
] as const;

export type Platform = (typeof SUPPORTED_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: "Instagram",
  facebook: "Facebook (Página)",
  instagram_story: "Instagram (Story)",
  threads: "Threads",
  youtube: "YouTube Shorts",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  kwai: "Kwai",
};

/**
 * Disponibilidade de AUTOMAÇÃO por plataforma:
 *   'ready'      → publicador implementado; basta o usuário CONECTAR a conta
 *   'credential' → publicador depende de credencial/auditoria externa
 *                  (TikTok Content Posting API: F-10; LinkedIn API: F-11)
 *   'unavailable'→ sem API pública OFICIAL de publicação — não automatizamos
 *                  por vias não oficiais (risco de banimento da conta)
 */
export const PLATFORM_AUTOMATION: Record<
  Platform,
  "ready" | "credential" | "unavailable"
> = {
  instagram: "ready",
  // M-175 — deriva da conexão do Instagram (mesmo token Meta); exige o escopo
  // pages_manage_posts no OAuth (reconexão do IG pra tokens antigos).
  facebook: "ready",
  // M-199 — deriva da conexão do Instagram: mesmo endpoint, mesmo escopo
  // (instagram_content_publish). Nada novo a conectar.
  instagram_story: "ready",
  threads: "ready",
  youtube: "ready",
  tiktok: "credential",
  linkedin: "credential",
  kwai: "unavailable",
};

/** Quais FORMATOS de conteúdo cada plataforma aceita do nosso pipeline. */
const PLATFORM_FORMATS: Record<Platform, ReadonlySet<string>> = {
  instagram: new Set(["image", "carousel", "reel"]),
  // M-175 — Página do Facebook: foto, multi-foto (attached_media) e Reel de
  // Página (video_reels; >90s cai pro post de vídeo comum — fallback do client).
  facebook: new Set(["image", "carousel", "reel"]),
  // M-199 — Story só de VÍDEO. Imagem e carrossel ficam de fora por decisão
  // editorial, não por limite da API: o Story existe aqui pra dar alcance ao
  // reel que já está no feed, e postar a capa de um carrossel como Story seria
  // material genérico — exatamente o que o M-187 proibiu.
  instagram_story: new Set(["reel"]),
  // Threads: TEXTO PURO, imagem, vídeo OU carrossel NATIVO (2–20 imagens, padrão
  // container→publish da Meta — ver ThreadsApiClient.publishCarousel). A legenda
  // segue o teto de 500 chars da rede. "text" = post nativo só-Threads (frase de
  // impacto) — IG/Shorts NÃO aceitam post sem mídia, então pulam (skipped).
  threads: new Set(["image", "carousel", "reel", "text"]),
  // YouTube Shorts: apenas vídeo vertical.
  youtube: new Set(["reel"]),
  // M-156 — TikTok aceita FOTOS também (Photo Mode: carrossel de até 35
  // imagens; o Zernio publica com media_type:"photo" + auto_add_music).
  // Queixa real do fundador: "vejo carrosséis o tempo todo na plataforma".
  tiktok: new Set(["reel", "image", "carousel"]),
  linkedin: new Set(["image", "carousel"]),
  kwai: new Set(["reel"]),
};

export function platformSupportsFormat(
  platform: Platform,
  format: string
): boolean {
  return PLATFORM_FORMATS[platform]?.has(format) ?? false;
}

export function isPlatform(value: string): value is Platform {
  return (SUPPORTED_PLATFORMS as readonly string[]).includes(value);
}

/**
 * Faz o parse do JSON de plataformas-alvo de uma publicação.
 * Null/inválido/vazio → ["instagram"] (compat. retroativa: tudo que existia
 * antes do v4.2 publica só no Instagram, como sempre fez).
 */
export function parseTargetPlatforms(raw: string | null | undefined): Platform[] {
  if (!raw) return ["instagram"];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ["instagram"];
    const valid = parsed.filter(
      (p): p is Platform => typeof p === "string" && isPlatform(p)
    );
    // dedup preservando ordem
    const seen = new Set<Platform>();
    const out: Platform[] = [];
    for (const p of valid) {
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
    return out.length > 0 ? out : ["instagram"];
  } catch {
    return ["instagram"];
  }
}
