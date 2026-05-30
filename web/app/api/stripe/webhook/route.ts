import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { db } from '@/lib/db';
import { subscriptions } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { toPlan, type Plan } from '@/lib/plans';

// Webhook do Stripe precisa do corpo cru (raw body) para verificar a
// assinatura. Em Next 15 App Router lemos com await req.text().
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Mapeia o status do Stripe para o status local da tabela subscriptions. */
function mapStatus(stripeStatus: Stripe.Subscription.Status): string {
  switch (stripeStatus) {
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'active';
  }
}

/** Deriva o Plan a partir do priceId presente na subscription do Stripe. */
function planFromSubscription(sub: Stripe.Subscription): Plan {
  const metaPlan = sub.metadata?.plan;
  if (metaPlan) {
    return toPlan(metaPlan);
  }
  const priceId = sub.items.data[0]?.price.id;
  if (priceId) {
    if (priceId === process.env.STRIPE_PRICE_STARTER) return 'starter';
    if (priceId === process.env.STRIPE_PRICE_PRO) return 'pro';
    if (priceId === process.env.STRIPE_PRICE_AGENCY) return 'agency';
  }
  return 'trial';
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ error: 'Webhook não configurado' }, { status: 500 });
  }

  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Assinatura ausente' }, { status: 400 });
  }

  // Raw body — NUNCA confiar no payload sem verificar a assinatura.
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'assinatura inválida';
    return NextResponse.json({ error: `Webhook signature failed: ${message}` }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const sessionObj = event.data.object as Stripe.Checkout.Session;
        const userId = sessionObj.client_reference_id ?? sessionObj.metadata?.userId;
        if (!userId) break;

        const customerId =
          typeof sessionObj.customer === 'string'
            ? sessionObj.customer
            : (sessionObj.customer?.id ?? null);
        const subscriptionId =
          typeof sessionObj.subscription === 'string'
            ? sessionObj.subscription
            : (sessionObj.subscription?.id ?? null);

        // Busca a subscription completa para extrair plano e período.
        let plan: Plan = toPlan(sessionObj.metadata?.plan);
        let currentPeriodEnd: Date | null = null;
        if (subscriptionId) {
          const stripeSub = await getStripe().subscriptions.retrieve(subscriptionId);
          plan = planFromSubscription(stripeSub);
          currentPeriodEnd = periodEnd(stripeSub);
        }

        await db
          .update(subscriptions)
          .set({
            plan,
            status: 'active',
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            currentPeriodEnd,
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.userId, userId));
        break;
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription;
        const userId = sub.metadata?.userId;
        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;

        const setValues = {
          plan: planFromSubscription(sub),
          status: mapStatus(sub.status),
          stripeCustomerId: customerId,
          stripeSubscriptionId: sub.id,
          currentPeriodEnd: periodEnd(sub),
          updatedAt: new Date(),
        };

        // Casa por userId (metadata) quando disponível; senão por subscriptionId.
        if (userId) {
          await db
            .update(subscriptions)
            .set(setValues)
            .where(eq(subscriptions.userId, userId));
        } else {
          await db
            .update(subscriptions)
            .set(setValues)
            .where(eq(subscriptions.stripeSubscriptionId, sub.id));
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const userId = sub.metadata?.userId;

        const setValues = {
          status: 'canceled',
          updatedAt: new Date(),
        };

        if (userId) {
          await db
            .update(subscriptions)
            .set(setValues)
            .where(eq(subscriptions.userId, userId));
        } else {
          await db
            .update(subscriptions)
            .set(setValues)
            .where(eq(subscriptions.stripeSubscriptionId, sub.id));
        }
        break;
      }

      default:
        // Eventos não tratados são ignorados (200 para o Stripe não reenviar).
        break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro ao processar evento';
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

/**
 * Extrai o fim do período atual da subscription do Stripe como Date.
 * current_period_end é unix seconds; ausente em alguns estados.
 */
function periodEnd(sub: Stripe.Subscription): Date | null {
  const unixSeconds =
    (sub as unknown as { current_period_end?: number }).current_period_end ??
    sub.items.data[0]?.current_period_end;
  return typeof unixSeconds === 'number' ? new Date(unixSeconds * 1000) : null;
}
