// src/billing/access.ts
//
// ELEGIBILIDADE DE ASSINATURA (W-26 — paywall). Fonte única da regra:
// o produto só age (gera/publica) para quem tem plano ATIVO ou trial
// dentro da validade. Cancelado / pagamento pendente / trial vencido /
// sem assinatura = bloqueado.
//
// Função PURA e testável (não toca no banco). A consulta de quais usuários
// estão elegíveis fica nas tasks (que já têm o db client).

export interface AccessSubscription {
  status: string;
  trialEndsAt: Date | null;
}

/**
 * Retorna true se a assinatura dá direito de uso AGORA.
 *   - 'active'   → sempre liberado
 *   - 'trialing' → liberado enquanto trialEndsAt estiver no futuro
 *   - demais ('canceled', 'past_due', etc.) ou ausente → bloqueado
 */
export function hasActiveAccess(
  sub: AccessSubscription | null | undefined,
  now: Date = new Date()
): boolean {
  if (!sub) return false;
  if (sub.status === "active") return true;
  if (sub.status === "trialing") {
    return sub.trialEndsAt != null && sub.trialEndsAt.getTime() > now.getTime();
  }
  return false;
}
