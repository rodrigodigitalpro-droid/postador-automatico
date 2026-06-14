// web/lib/access.ts
//
// ELEGIBILIDADE DE ASSINATURA (W-26 — paywall). Mesma regra do motor
// (src/billing/access.ts): o produto só age para quem tem plano ATIVO ou
// trial dentro da validade. Cancelado / pagamento pendente / trial vencido
// = bloqueado. Mantém o painel navegável; apenas as ações que geram custo
// (gerar conteúdo, ativar autopilot, conectar conta) são travadas.

import { getOrCreateSubscription } from '@/lib/stripe';

export interface AccessSubscription {
  status: string;
  trialEndsAt: Date | null;
}

/** Regra pura: a assinatura dá direito de uso AGORA? */
export function hasActiveAccess(
  sub: AccessSubscription | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!sub) return false;
  if (sub.status === 'active') return true;
  if (sub.status === 'trialing') {
    return sub.trialEndsAt != null && sub.trialEndsAt.getTime() > now.getTime();
  }
  return false;
}

/**
 * Elegibilidade do usuário atual (cria trial se inexistente).
 * Retorna a assinatura junto para evitar uma segunda query.
 */
export async function getUserAccess(userId: string): Promise<{
  entitled: boolean;
  subscription: Awaited<ReturnType<typeof getOrCreateSubscription>>;
}> {
  const subscription = await getOrCreateSubscription(userId);
  return { entitled: hasActiveAccess(subscription), subscription };
}

/** Mensagem padrão exibida quando uma ação é bloqueada pelo paywall. */
export const PAYWALL_MESSAGE =
  'Seu período de teste terminou ou não há plano ativo. Assine em Planos para reativar a geração e a publicação automática.';
