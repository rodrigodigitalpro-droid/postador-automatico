import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { db } from '@/lib/db';
import { subscriptions, stripeWebhookEvents, users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { toPlan, type Plan } from '@/lib/plans';
import {
  shouldApplyEvent,
  shouldNotifyPastDue,
  stripeEventDate,
} from '@/lib/stripe-webhook-guards';
import { sendPaymentFailedEmail } from '@/lib/email';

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
    // D3 (M-108) — 'incomplete' (1ª cobrança ainda não confirmada) e 'paused'
    // (pausa de cobrança) NÃO dão acesso: mapeiam para 'past_due' (bloqueado
    // pelo paywall) até o Stripe confirmar o pagamento e emitir 'active'.
    case 'incomplete':
    case 'paused':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      // D3 (M-108) — status desconhecido NÃO pode conceder acesso. Cai para
      // 'past_due' (bloqueado) e avisa para investigarmos o status novo do Stripe.
      console.warn('[stripe/webhook] status de subscription desconhecido — tratado como past_due:', stripeStatus);
      return 'past_due';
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

/**
 * Localiza a linha ATUAL de subscription para casar o evento (por userId do
 * metadata quando disponível; senão pelo stripeSubscriptionId). Precisamos do
 * estado anterior (status → dunning) e do lastStripeEventAt (guard de ordem)
 * ANTES de aplicar o UPDATE. Retorna null quando não há linha correspondente.
 */
async function findSubscriptionRow(userId: string | null | undefined, subscriptionId: string | null) {
  if (userId) {
    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .limit(1);
    return row ?? null;
  }
  if (subscriptionId) {
    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.stripeSubscriptionId, subscriptionId))
      .limit(1);
    return row ?? null;
  }
  return null;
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

  // ── AUD-F4 · IDEMPOTÊNCIA (dedupe de retries do Stripe) ──
  // O Stripe REENVIA o MESMO event.id em qualquer resposta não-2xx ou por retry
  // de rede. O INSERT com onConflictDoNothing().returning() é a TRAVA ATÔMICA:
  //   - linha voltou  → 1º processamento deste event.id (segue para os handlers)
  //   - nada voltou   → duplicado (outra entrega já registrou) → 200 e ignora.
  // DECISÃO (insert-antes-dos-handlers + delete-on-failure): registramos ANTES
  // de processar para travar processamento concorrente do mesmo evento; se um
  // handler falhar depois, DELETAMOS a linha antes de re-lançar, para o retry
  // legítimo do Stripe conseguir reprocessar. Alternativa "inserir só após
  // sucesso" foi rejeitada: deixaria uma janela em que duas entregas simultâneas
  // do mesmo evento passariam pela checagem e aplicariam o UPDATE em duplicidade.
  const eventDate = stripeEventDate(event.created);
  const [inserted] = await db
    .insert(stripeWebhookEvents)
    .values({ id: event.id, type: event.type, eventCreatedAt: eventDate })
    .onConflictDoNothing({ target: stripeWebhookEvents.id })
    .returning();

  if (!inserted) {
    console.info('[stripe/webhook] evento duplicado ignorado', event.id, event.type);
    return NextResponse.json({ received: true, duplicate: true });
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

        // GUARD DE ORDEM: se um evento mais novo já foi aplicado nesta linha,
        // ignoramos este (checkout atrasado não pode reverter um estado recente).
        const current = await findSubscriptionRow(userId, subscriptionId);
        if (current && !shouldApplyEvent(eventDate, current.lastStripeEventAt)) {
          console.warn('[stripe/webhook] evento fora de ordem ignorado — estado mais novo já aplicado', event.id, event.type);
          break;
        }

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
            lastStripeEventAt: eventDate,
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.userId, userId));
        break;
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription;
        const userId = sub.metadata?.userId;
        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;

        // Estado ANTERIOR: preciso para o guard de ordem e para o dunning
        // (só notifico na TRANSIÇÃO para past_due, não a cada retry de cobrança).
        const current = await findSubscriptionRow(userId, sub.id);
        if (current && !shouldApplyEvent(eventDate, current.lastStripeEventAt)) {
          console.warn('[stripe/webhook] evento fora de ordem ignorado — estado mais novo já aplicado', event.id, event.type);
          break;
        }

        const newStatus = mapStatus(sub.status);
        const setValues = {
          plan: planFromSubscription(sub),
          status: newStatus,
          stripeCustomerId: customerId,
          stripeSubscriptionId: sub.id,
          currentPeriodEnd: periodEnd(sub),
          lastStripeEventAt: eventDate,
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

        // ── AUD-F4 · DUNNING (churn silencioso por cartão expirado) ──
        // Só na entrada em past_due. sendPaymentFailedEmail é gracioso (sem
        // RESEND_API_KEY só loga; falha de envio é engolida) — nunca derruba
        // o webhook.
        if (current && shouldNotifyPastDue(current.status, newStatus)) {
          const email = await ownerEmail(current.userId);
          if (email) {
            await sendPaymentFailedEmail({ to: email });
          }
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const userId = sub.metadata?.userId;

        // GUARD DE ORDEM: um deleted é terminal, mas ainda respeitamos o carimbo
        // para não reverter um estado emitido com created POSTERIOR (raro, mas
        // possível se o Stripe reordenar) — a decisão fica centralizada no guard.
        const current = await findSubscriptionRow(userId, sub.id);
        if (current && !shouldApplyEvent(eventDate, current.lastStripeEventAt)) {
          console.warn('[stripe/webhook] evento fora de ordem ignorado — estado mais novo já aplicado', event.id, event.type);
          break;
        }

        const setValues = {
          status: 'canceled',
          lastStripeEventAt: eventDate,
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
    // AUD-F4 — o handler falhou APÓS registrarmos o dedupe. Removemos a linha
    // de stripe_webhook_events para que o RETRY legítimo do Stripe reprocesse
    // este event.id (senão o dedupe o descartaria como "duplicado" e o estado
    // ficaria dessincronizado). Devolvemos não-2xx de propósito para o Stripe
    // reenviar.
    try {
      await db.delete(stripeWebhookEvents).where(eq(stripeWebhookEvents.id, event.id));
    } catch (cleanupErr) {
      console.error('[stripe/webhook] falha ao limpar registro de dedupe após erro no handler', event.id, cleanupErr);
    }
    const message = err instanceof Error ? err.message : 'erro ao processar evento';
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

/**
 * Busca o email do dono da subscription (para o dunning). Best-effort:
 * retorna null se não achar — o chamador simplesmente não envia o email.
 */
async function ownerEmail(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.email ?? null;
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
