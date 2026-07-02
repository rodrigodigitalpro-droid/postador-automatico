// web/lib/stripe-webhook-guards.ts
//
// AUD-F4 — DECISÕES PURAS do webhook do Stripe, extraídas da rota para poder
// testá-las sem banco/rede/Stripe. A rota (app/api/stripe/webhook/route.ts)
// faz o IO (INSERT de dedupe, UPDATE em subscriptions, envio de email) e
// delega TODA a lógica de decisão para estas funções puras. Testado da raiz
// pelo vitest (src/billing/__tests__/stripe-webhook-guards.test.ts).

/**
 * GUARD DE ORDEM. O Stripe NÃO garante a ordem de entrega dos webhooks: um
 * `subscription.updated` atrasado pode chegar DEPOIS de um
 * `subscription.deleted`. Só aplicamos um evento se ele for igual ou mais novo
 * que o último já aplicado — senão o evento velho sobrescreveria um estado
 * mais recente (ex.: reabrir 'canceled' como 'active') e o paywall vazaria.
 *
 * @param eventCreatedAt  event.created do evento chegando (já convertido p/ Date).
 * @param lastAppliedAt   subscriptions.lastStripeEventAt atual (null se nenhum
 *                        evento foi aplicado ainda → sempre aplica).
 * @returns true = aplicar o UPDATE; false = ignorar (estado mais novo já vigente).
 */
export function shouldApplyEvent(
  eventCreatedAt: Date,
  lastAppliedAt: Date | null | undefined,
): boolean {
  // Sem carimbo anterior: primeiro evento aplicado nesta assinatura → aplica.
  if (!lastAppliedAt) return true;
  // Empate (>=) conta como "aplicar": dois eventos no mesmo segundo epoch são
  // raros e reprocessar o mais recente é seguro (idempotente no .set()).
  return eventCreatedAt.getTime() >= lastAppliedAt.getTime();
}

/**
 * DUNNING (churn silencioso por cartão expirado). Só notificamos o cliente na
 * TRANSIÇÃO para 'past_due' — o Stripe reenvia `subscription.updated` a cada
 * tentativa de cobrança falha, e disparar email em todos spamaria o cliente.
 *
 * @param prevStatus  status ANTERIOR da linha em subscriptions (ex.: 'active').
 * @param newStatus   status NOVO já mapeado (mapStatus) do evento do Stripe.
 * @returns true = enviar o email de falha de pagamento (1x na entrada).
 */
export function shouldNotifyPastDue(
  prevStatus: string | null | undefined,
  newStatus: string,
): boolean {
  return newStatus === 'past_due' && prevStatus !== 'past_due';
}

/**
 * Converte o `event.created` do Stripe (epoch em SEGUNDOS) para Date.
 * Centralizado aqui para a rota e os testes usarem exatamente a mesma
 * conversão (fonte única de verdade do carimbo de ordem).
 */
export function stripeEventDate(createdEpochSeconds: number): Date {
  return new Date(createdEpochSeconds * 1000);
}
