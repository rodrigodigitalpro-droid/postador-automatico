// web/lib/platforms.ts
// Espelha src/publish/platforms.ts do MOTOR (manter em sincronia) — versão
// orientada a UI: labels, disponibilidade de automação e formatos aceitos.

export const SUPPORTED_PLATFORMS = [
  'instagram',
  'threads',
  'youtube',
  'tiktok',
  'linkedin',
  'kwai',
] as const;

export type Platform = (typeof SUPPORTED_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: 'Instagram',
  threads: 'Threads',
  youtube: 'YouTube Shorts',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  kwai: 'Kwai',
};

/**
 * 'ready'      → publicador pronto; usuário só precisa CONECTAR a conta
 * 'credential' → depende de credencial/auditoria externa (F-10/F-11)
 * 'unavailable'→ sem API pública oficial de publicação
 */
export const PLATFORM_AUTOMATION: Record<
  Platform,
  'ready' | 'credential' | 'unavailable'
> = {
  instagram: 'ready',
  threads: 'ready',
  youtube: 'ready',
  tiktok: 'credential',
  linkedin: 'credential',
  kwai: 'unavailable',
};

export const PLATFORM_UNAVAILABLE_REASON: Partial<Record<Platform, string>> = {
  tiktok: 'Aguardando auditoria da API oficial do TikTok',
  linkedin: 'Aguardando aprovação da API do LinkedIn',
  kwai: 'O Kwai não oferece API pública oficial de publicação',
};

const PLATFORM_FORMATS: Record<Platform, ReadonlySet<string>> = {
  instagram: new Set(['image', 'carousel', 'reel']),
  // 'text' = post de texto puro nativo do Threads (sem mídia). Só o Threads aceita.
  threads: new Set(['image', 'carousel', 'reel', 'text']),
  youtube: new Set(['reel']),
  tiktok: new Set(['reel']),
  linkedin: new Set(['image', 'carousel']),
  kwai: new Set(['reel']),
};

export function platformSupportsFormat(
  platform: Platform,
  format: string,
): boolean {
  return PLATFORM_FORMATS[platform]?.has(format) ?? false;
}

export function isPlatform(value: string): value is Platform {
  return (SUPPORTED_PLATFORMS as readonly string[]).includes(value);
}
