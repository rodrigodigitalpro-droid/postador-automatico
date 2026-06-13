/**
 * Música de fundo dos reels (M-41).
 *
 * Ordem de escolha do mood:
 *   1. tendência do dia (pulso de mercado — estilo de trilha em alta no nicho)
 *   2. mood padrão do nicho (perfil único, M-16)
 *   3. demais moods da biblioteca (qualquer trilha > vídeo mudo)
 *
 * HISTÓRICO: a versão anterior consultava `pixabay.com/api/?media_type=music`,
 * endpoint que NÃO existe na API oficial (só imagens e vídeos) — a busca
 * falhava em silêncio e os vídeos saíam sem música. A fonte agora é a
 * biblioteca de trilhas no R2 (music-library, ação F-16 popula as pastas).
 */
import { resolveNicheProfile } from "../niches/niche-profile.js";
import {
  MUSIC_MOODS,
  fetchLibraryTrack,
  normalizeMood,
} from "./music-library.js";

export async function fetchBackgroundMusic(
  niche: string,
  trendMood?: string | null
): Promise<Buffer | null> {
  const nicheMood = resolveNicheProfile(niche).musicMood;
  const trend = normalizeMood(trendMood);

  const order = [
    ...new Set([...(trend ? [trend] : []), nicheMood, ...MUSIC_MOODS]),
  ];

  return fetchLibraryTrack(order);
}
