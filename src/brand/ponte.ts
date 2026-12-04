/**
 * ponte — P-0009/T-02 (Playbook §8.18.2, OR4): o nome da rede na lista
 * `ponte_tweet_reel.redes`. O Story do Instagram segue a rede do feed. PURO.
 */
export function redeDaPonte(platform: string): string {
  return platform === "instagram_story" ? "instagram" : platform;
}
