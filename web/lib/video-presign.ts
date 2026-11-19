// ============================================================
// W-48 — PRESIGN DE VÍDEO ATRÁS DE PAYWALL E COTA.
//
// getVideoUploadUrl assina um PUT de até 200 MB no R2 (plano free de 10 GB).
// Antes, bastava estar logado: qualquer conta (trial vencido, sem plano, cota
// esgotada) podia encher o bucket sem nunca conseguir criar o post. Agora o
// presign exige o MESMO direito que o createVideoPost exige depois (plano
// ativo/trial válido + cota mensal com folga). A checagem de cota aqui é
// SOMENTE LEITURA — quem consome o crédito continua sendo o createVideoPost.
//
// Regra pura (sem db/stripe) para ser testável isoladamente.
// ============================================================

export type CanPresignVideoResult =
  | { ok: true }
  | { ok: false; reason: 'paywall' | 'quota' };

export function canPresignVideo(input: {
  entitled: boolean;
  used: number;
  limit: number;
}): CanPresignVideoResult {
  if (!input.entitled) return { ok: false, reason: 'paywall' };
  // Infinity = ilimitado. Mesmo critério do incremento atômico do
  // createVideoPost (lt(used, limit)): só passa quem ainda tem crédito.
  if (input.limit !== Infinity && !(input.used < input.limit)) {
    return { ok: false, reason: 'quota' };
  }
  return { ok: true };
}

/**
 * Uso efetivo do mês SEM escrever no banco: se o contador não foi zerado neste
 * mês (resetAt nulo ou anterior ao início do mês), o reset condicional do
 * createVideoPost o zeraria — então conta como 0.
 */
export function effectiveUsedThisMonth(
  used: number | null | undefined,
  resetAt: Date | null | undefined,
  monthStart: Date,
): number {
  if (resetAt == null || resetAt.getTime() < monthStart.getTime()) return 0;
  return used ?? 0;
}
