// ============================================================
// W-46 — DONO DO RADAR DE VIRAIS.
//
// O radar v1 roda só pro FUNDADOR (env VIRAL_RADAR_USER_ID, o mesmo que o motor
// lê). Fonte única da checagem: a página decide o que renderizar e as server
// actions do radar (scanRadarNow, addManualCandidate, buildViralReel e
// buildTweetPrint — W-71) barram quem não é o dono antes de qualquer efeito. O
// valor do env NUNCA sai do server nem aparece em mensagem de erro.
//
// Env vazio/ausente = NINGUÉM é dono (fail-closed).
// ============================================================

export function isRadarOwner(userId: string | null | undefined): boolean {
  const radarUserId = process.env.VIRAL_RADAR_USER_ID?.trim();
  if (!radarUserId || !userId) return false;
  return userId === radarUserId;
}

/** Mensagem genérica pro não-dono — não revela o env nem quem tem acesso. */
export const RADAR_NOT_AVAILABLE_MESSAGE =
  'O radar de virais ainda não está disponível para a sua conta.';
