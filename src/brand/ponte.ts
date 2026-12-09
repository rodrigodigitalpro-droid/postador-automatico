/**
 * ponte — P-0009/T-02 (Playbook §8.18.2, OR4): o nome da rede na lista
 * `ponte_tweet_reel.redes`. O Story do Instagram segue a rede do feed. PURO.
 */
export function redeDaPonte(platform: string): string {
  return platform === "instagram_story" ? "instagram" : platform;
}

/** O pedaço de `parametros_marca` que a ponte lê (estrutural, sem importar o Zod). */
export interface ParametrosDaPonte {
  ponte_tweet_reel: { ligada: boolean; redes: string[] };
}

/**
 * P-0009 (09/12/2026) — a ponte do tweet-reel está desligada para esta conta?
 * `params` é o retorno de `playbookRegimeFor` (null = fora do regime playbook
 * ou conta de cliente → false, nada muda). Desligada = `ligada: false` ou lista
 * de redes vazia: nenhuma rede publicaria o tweet-reel, então montar um (IA,
 * download, render) só gasta e termina em 'skipped' em todas as redes. PURO.
 */
export function ponteDesligada(params: ParametrosDaPonte | null | undefined): boolean {
  if (!params) return false;
  return !params.ponte_tweet_reel.ligada || params.ponte_tweet_reel.redes.length === 0;
}

/** O motivo gravado no slot vazio e no log quando a ponte desligada barra o tweet-reel. */
export const MOTIVO_PONTE_DESLIGADA =
  "ponte do tweet-reel desligada (parametros_marca.ponte_tweet_reel, decisão do dono de 06/12/2026): nenhum tweet-reel montado";
