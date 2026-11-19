import { cache } from 'react';
import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { getOrCreateSubscription } from '@/lib/stripe';

// ============================================================
// W-59 — sessão e assinatura DEDUPLICADAS por request.
//
// O layout de (dashboard) valida a sessão e o paywall (M-148) e a página
// renderizada logo em seguida relia as MESMAS coisas: 2× getSession (query de
// sessão no banco via Better Auth) + 2× getOrCreateSubscription por navegação.
// `cache()` do React memoiza dentro de UM render de Server Components (escopo
// da request): layout e página compartilham o resultado, sem vazar entre
// requests/usuários.
//
// Directive: usar APENAS em Server Components (layout/page). Em server
// actions e route handlers manter as chamadas diretas (`auth.api.getSession`,
// `getOrCreateSubscription`) — fora do render o `cache()` não memoiza e o
// estado precisa ser relido fresco após mutações.
// ============================================================

/** Sessão Better Auth da request atual (memoizada por request). */
export const getSessionCached = cache(async () =>
  auth.api.getSession({ headers: await headers() })
);

/**
 * Assinatura do usuário (cria o trial se inexistente — BILL-01), memoizada por
 * request. A chave é o `userId`; layout e página passam o mesmo id.
 */
export const getSubscriptionCached = cache(async (userId: string) =>
  getOrCreateSubscription(userId)
);
