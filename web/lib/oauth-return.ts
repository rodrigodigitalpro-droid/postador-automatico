// ============================================================
// W-56 — PARA ONDE O CALLBACK OAUTH DEVOLVE O USUÁRIO.
//
// PORQUÊ: o callback do Instagram sempre voltava para /onboarding?ig=…, então
// quem já tinha concluído o onboarding (reconectando pelo /settings) caía de
// volta no wizard. E os de Threads/YouTube sempre voltavam para /settings,
// tirando do wizard quem conectava durante o onboarding. A decisão agora
// depende de UMA coisa: o usuário já concluiu o onboarding?
//
// - não concluiu → /onboarding (com o status no formato que a página lê)
// - concluiu     → Instagram: /dashboard?ig=… (o dashboard já lê `ig`);
//                  Threads/YouTube: /settings?conn=<rede>_<status> (inalterado)
//
// PURA (sem I/O) para ser testada sem Next.
// ============================================================

export type OAuthProvider = 'instagram' | 'threads' | 'youtube';

export function oauthReturnPath(
  provider: OAuthProvider,
  status: string,
  onboardingCompleted: boolean
): string {
  const s = encodeURIComponent(status);
  if (provider === 'instagram') {
    return onboardingCompleted ? `/dashboard?ig=${s}` : `/onboarding?ig=${s}`;
  }
  const conn = `${provider}_${s}`;
  return onboardingCompleted ? `/settings?conn=${conn}` : `/onboarding?conn=${conn}`;
}

/**
 * Lê o `onboardingCompleted` (additionalField do Better Auth) do usuário da
 * sessão. Ausente/indefinido → false (mesmo default do dashboard).
 */
export function isOnboardingCompleted(user: unknown): boolean {
  return (
    typeof user === 'object' &&
    user !== null &&
    (user as { onboardingCompleted?: unknown }).onboardingCompleted === true
  );
}
