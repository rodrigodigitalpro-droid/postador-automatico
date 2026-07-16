// src/publish/audio-policy.ts
//
// M-140 — POLÍTICA DE ÁUDIO POR REDE (decisão do fundador, 2026-07-16):
// "cada plataforma recebe o post conforme ela aceita — se pode com som,
// publica com som; se não pode, publica sem; uma rede nunca degrada a outra."
//
// A regra por rede:
//   • youtube  → SEM música de biblioteca. Content ID reivindica trilhas do
//     Pixabay e Short >60s com claim ativa é BLOQUEADO no mundo todo (caso
//     real 2026-07-15: 2 de 3 Shorts bloqueados — M-139).
//   • instagram/threads/tiktok/linkedin → música de biblioteca OK (licença
//     Pixabay cobre uso comercial; nenhum bloqueio observado nessas redes).
//
// O reel é produzido em DUAS variantes a partir de UM render (master limpo +
// mix pós-processo): publications.media_url (com trilha) e
// publications.media_url_no_music (sem trilha). Este módulo é a fonte única
// de verdade de qual variante cada rede recebe. Módulo-FOLHA: sem imports.

/** Redes onde música de biblioteca é PROIBIDA (claim/bloqueio comprovado). */
export const NO_LIBRARY_MUSIC_PLATFORMS: ReadonlySet<string> = new Set([
  "youtube",
]);

/** A rede aceita trilha de biblioteca? (desconhecida → true: só bloqueamos
 *  onde o problema é comprovado; a vigilância pós-publicação cobre o resto). */
export function platformAllowsLibraryMusic(platform: string): boolean {
  return !NO_LIBRARY_MUSIC_PLATFORMS.has(platform);
}

/** Alguma rede-alvo aceita música? (false → nem vale buscar trilha). */
export function anyTargetWantsMusic(targets: readonly string[]): boolean {
  return targets.some(platformAllowsLibraryMusic);
}

/**
 * Resolve qual URL de mídia a rede recebe.
 * youtube → variante SEM música quando existe; fallback pra principal
 * (posts pré-M-140: a principal já saía muda quando mirava YouTube — M-139).
 * Demais redes → principal (com música quando o post tem trilha).
 */
export function resolvePublishMediaUrl(
  platform: string,
  mediaUrl: string | null,
  mediaUrlNoMusic: string | null | undefined
): string | null {
  if (!platformAllowsLibraryMusic(platform)) {
    return mediaUrlNoMusic ?? mediaUrl;
  }
  return mediaUrl;
}
