// web/lib/platforms.ts
// Espelha src/publish/platforms.ts do MOTOR (manter em sincronia) — versão
// orientada a UI: labels, disponibilidade de automação e formatos aceitos.

export const SUPPORTED_PLATFORMS = [
  'instagram',
  // M-175 — Página do Facebook vinculada ao IG (a Meta não cruza posts de
  // API; o motor publica direto na Página com o MESMO token do Instagram).
  'facebook',
  // M-199 — STORY do Instagram. Rede SEPARADA de propósito: publication_targets
  // tem índice único (publicationId, platform), então feed e story só coexistem
  // na mesma publicação com chaves distintas. Usa a MESMA conexão do Instagram.
  'instagram_story',
  'threads',
  'youtube',
  'tiktok',
  'linkedin',
  'kwai',
] as const;

export type Platform = (typeof SUPPORTED_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook (Página)',
  instagram_story: 'Instagram (Story)',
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
  // M-175 — deriva da conexão do Instagram (mesmo token Meta).
  facebook: 'ready',
  // M-199 — deriva da conexão do Instagram (mesmo endpoint e escopo).
  instagram_story: 'ready',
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
  // M-175 — Página do FB: foto, multi-foto e reel (>90s vira vídeo comum).
  facebook: new Set(['image', 'carousel', 'reel']),
  // M-199 — Story só de VÍDEO (decisão editorial: capa de carrossel como Story
  // seria material genérico, o que o M-187 proibiu).
  instagram_story: new Set(['reel']),
  // 'text' = post de texto puro nativo do Threads (sem mídia). Só o Threads aceita.
  threads: new Set(['image', 'carousel', 'reel', 'text']),
  youtube: new Set(['reel']),
  // M-156 — TikTok também aceita FOTOS (Photo Mode: carrossel de até 35
  // imagens via API; o motor publica com media_type "photo" + auto_add_music).
  tiktok: new Set(['reel', 'image', 'carousel']),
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

/**
 * M-142 — redes publicadas VIA ZERNIO (fase 1, uso interno): habilitadas por
 * env do SERVIDOR (Vercel) `ZERNIO_PLATFORMS="tiktok,linkedin"`. Elas contam
 * como "conectadas" no seletor da aprovação e na validação da action — a
 * conta real vive no Zernio, mapeada no MOTOR por ZERNIO_ACCOUNT_<REDE>.
 * Semi-auto por construção: o dono seleciona a rede POR POST na aprovação.
 * PURA (raw injetável p/ teste); env ausente → [] (tudo como sempre).
 */
const ZERNIO_ALLOW: ReadonlySet<string> = new Set(['tiktok', 'linkedin']);

export function zernioPlatformsFromEnv(
  raw: string | undefined = process.env.ZERNIO_PLATFORMS
): Platform[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is Platform => isPlatform(p) && ZERNIO_ALLOW.has(p));
}

/**
 * M-142 (review — cross-tenant) — redes do Zernio disponíveis pra ESTE
 * usuário. A conta do Zernio é ÚNICA (uso interno): só o dono
 * (`ZERNIO_USER_ID`) enxerga TikTok/LinkedIn; qualquer outro usuário do SaaS
 * → [] (fail-closed). Env ausente → ninguém. PURA (args injetáveis p/ teste).
 */
export function zernioPlatformsForUser(
  userId: string | null | undefined,
  rawPlatforms: string | undefined = process.env.ZERNIO_PLATFORMS,
  ownerId: string | undefined = process.env.ZERNIO_USER_ID
): Platform[] {
  const owner = (ownerId ?? '').trim();
  if (!owner || !userId || userId !== owner) return [];
  return zernioPlatformsFromEnv(rawPlatforms);
}

/**
 * M-199c — PARA ONDE O BOTÃO "Conectar" LEVA, por rede.
 *
 * Vive aqui (e não dentro do componente) porque é METADADO de plataforma, e
 * porque assim dá pra TESTAR que nenhuma rede 'ready' ficou sem destino —
 * rede sem entrada aqui caía num href '#', botão que não faz nada.
 *
 * Já aconteceu duas vezes: com a Página do Facebook (M-175b, queixa do
 * fundador) e com o Story (M-199c, mesma queixa). Ambas derivam da conexão do
 * Instagram: mesmo token, mesmo OAuth, nenhum fluxo próprio.
 */
export const CONNECT_URL: Partial<Record<Platform, string>> = {
  instagram: '/api/auth/instagram/start',
  facebook: '/api/auth/instagram/start',
  instagram_story: '/api/auth/instagram/start',
  threads: '/api/auth/threads/start',
  youtube: '/api/auth/youtube/start',
};

/**
 * Redes que NÃO têm conexão própria: derivam do Instagram (mesmo token Meta).
 * Não têm linha em social_accounts e não podem ser desconectadas isoladamente.
 */
export const DERIVED_FROM_INSTAGRAM: readonly Platform[] = [
  'facebook',
  'instagram_story',
];

/**
 * M-199e — expande uma lista de redes CONECTADAS com as que DERIVAM delas.
 *
 * Existe porque a mesma pergunta — "esta rede conta como conectada?" — foi
 * respondida à mão em CINCO lugares diferentes nesta semana, sempre com um
 * `if` literal citando só o Facebook, escrito quando ele era a única rede
 * derivada. Cada lugar novo que esquecia o Story virava um bug distinto para
 * o dono: botão morto, salvamento recusado, checkbox travado.
 *
 * Chame isto em vez de escrever o nome da rede à mão. O teste
 * platforms-espelho garante que a lista de derivadas não fica defasada.
 */
export function withDerivedPlatforms(
  connected: readonly string[]
): string[] {
  const set = new Set(connected);
  if (set.has('instagram')) {
    for (const d of DERIVED_FROM_INSTAGRAM) set.add(d);
  }
  return [...set];
}
