/**
 * Música de fundo dos reels (M-41).
 *
 * Ordem de escolha do mood:
 *   1. mood DO POST (M-66 — a IA que escreveu o roteiro casa a trilha ao TOM do
 *      conteúdo; é a escolha mais específica e vence as demais)
 *   2. tendência do dia (pulso de mercado — estilo de trilha em alta no nicho)
 *   3. mood padrão do nicho (perfil único, M-16)
 *   4. demais moods da biblioteca (qualquer trilha > vídeo mudo)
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
  trendMood?: string | null,
  contentMood?: string | null
): Promise<Buffer | null> {
  const nicheMood = resolveNicheProfile(niche).musicMood;
  const content = normalizeMood(contentMood); // M-66 — mood do post (1ª escolha)
  const trend = normalizeMood(trendMood);

  const order = [
    ...new Set([
      ...(content ? [content] : []),
      ...(trend ? [trend] : []),
      nicheMood,
      ...MUSIC_MOODS,
    ]),
  ];

  return fetchLibraryTrack(order);
}
