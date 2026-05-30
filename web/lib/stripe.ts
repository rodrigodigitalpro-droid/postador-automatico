import Stripe from 'stripe';
import { db } from '@/lib/db';
import { subscriptions, type Subscription } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';

// ============================================================
// CLIENTE STRIPE — init LAZY.
// NÃO lançar erro no carregamento do módulo se a env var faltar
// (senão o build quebra sem chaves configuradas). O erro só é
// lançado dentro de getStripe(), quando uma chamada real ocorre.
// ============================================================

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY não está configurada');
  }
  if (!_stripe) {
    _stripe = new Stripe(key);
  }
  return _stripe;
}

/**
 * Retorna a subscription do usuário, criando uma 'trial' (status
 * 'trialing', trialEndsAt = agora + 7 dias) se ainda não existir.
 * Não chama o Stripe — apenas garante a linha local no banco.
 */
export async function getOrCreateSubscription(userId: string): Promise<Subscription> {
  const [existing] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);

  if (existing) {
    return existing;
  }

  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000);

  const [created] = await db
    .insert(subscriptions)
    .values({
      id: crypto.randomUUID(),
      userId,
      plan: 'trial',
      status: 'trialing',
      trialEndsAt,
    })
    .onConflictDoNothing({ target: subscriptions.userId })
    .returning();

  if (created) {
    return created;
  }

  // Corrida: outra request criou a subscription entre o SELECT e o INSERT.
  const [fallback] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);
  return fallback!;
}
