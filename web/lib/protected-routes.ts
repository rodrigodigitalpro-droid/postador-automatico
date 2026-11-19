// ============================================================
// W-47 — prefixos das rotas protegidas pelo middleware.ts.
// O config.matcher do Next precisa ser um literal ESTÁTICO (não pode
// referenciar esta constante), então aqui fica o ESPELHO reutilizável. O teste
// lib/middleware-matcher.test.ts compara as duas listas e exige que toda pasta
// de app/(dashboard) esteja coberta — rota nova fora do matcher recebe
// x-pathname do cliente (forjável) e fura a suspensão do layout (M-148).
// ============================================================

export const PROTECTED_ROUTE_PREFIXES = [
  '/dashboard',
  '/onboarding',
  '/settings',
  '/calendar',
  '/billing',
  '/history',
  '/perfil',
  '/admin',
  '/radar',
  '/roteiros',
  '/strategy',
  '/insights',
  '/engajar',
] as const;

/** Converte um prefixo no padrão do matcher do Next (`/x/:path*`). */
export function toMatcherPattern(prefix: string): string {
  return `${prefix}/:path*`;
}
