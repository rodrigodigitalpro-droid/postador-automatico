'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { subscriptions } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getStripe, getOrCreateSubscription } from '@/lib/stripe';
import { PLANS, type PurchasablePlan } from '@/lib/plans';

const createCheckoutSchema = z.object({
  plan: z.enum(['starter', 'pro', 'agency']),
});

export type CreateCheckoutResult = { success: false; error: string };

/**
 * BILL-02 — Cria uma Stripe Checkout Session (mode subscription) para o
 * plano escolhido e redireciona o usuário para o Checkout do Stripe.
 * Em sucesso, o Stripe redireciona para /billing?success=true.
 *
 * Segurança: a sessão Better Auth é revalidada e o userId vem SEMPRE da
 * sessão (nunca do client). O plano do client é validado contra um enum.
 */
export async function createCheckoutSession(rawData: unknown): Promise<CreateCheckoutResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = createCheckoutSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Plano inválido' };
  }

  // zod já garante que plan é um plano comprável (starter|pro|agency).
  const plan: PurchasablePlan = parsed.data.plan;
  const priceId = PLANS[plan].stripePriceId;
  if (!priceId) {
    return {
      success: false,
      error: 'Plano indisponível no momento (price do Stripe não configurado)',
    };
  }

  const userId = session.user.id;
  const userEmail = session.user.email;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

  let checkoutUrl: string;
  try {
    const subscription = await getOrCreateSubscription(userId);
    const stripe = getStripe();

    const checkout = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${appUrl}/billing?success=true`,
      cancel_url: `${appUrl}/billing?canceled=true`,
      // Reaproveita o customer se já existir; senão deixa o Stripe criar.
      ...(subscription.stripeCustomerId
        ? { customer: subscription.stripeCustomerId }
        : { customer_email: userEmail }),
      // client_reference_id liga o evento do webhook ao usuário local.
      client_reference_id: userId,
      subscription_data: {
        metadata: { userId, plan },
      },
      metadata: { userId, plan },
    });

    if (!checkout.url) {
      return { success: false, error: 'Não foi possível iniciar o checkout' };
    }

    // Persiste o plano pretendido (status muda só via webhook após pagamento).
    await db
      .update(subscriptions)
      .set({ plan, updatedAt: new Date() })
      .where(eq(subscriptions.userId, userId));

    checkoutUrl = checkout.url;
  } catch (err) {
    console.error('[billing] checkout error', err);
    return { success: false, error: 'Erro ao criar checkout. Tente novamente.' };
  }

  // redirect() lança NEXT_REDIRECT — manter FORA do try/catch.
  redirect(checkoutUrl);
}

export type BillingPortalResult = { success: false; error: string };

/**
 * BILL-04 — Abre o Stripe Customer Portal para o usuário GERENCIAR a assinatura
 * (trocar plano, atualizar cartão, CANCELAR). Requer um stripeCustomerId já
 * existente (criado no primeiro checkout). Em sucesso, redireciona ao portal;
 * ao terminar, o Stripe devolve para /billing.
 *
 * Segurança: userId SEMPRE da sessão; o customer vem do registro local do
 * próprio usuário (nunca do client) — impossível abrir o portal de outro.
 */
export async function createBillingPortalSession(): Promise<BillingPortalResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const userId = session.user.id;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

  let portalUrl: string;
  try {
    const subscription = await getOrCreateSubscription(userId);
    if (!subscription.stripeCustomerId) {
      return {
        success: false,
        error: 'Você ainda não tem uma assinatura para gerenciar. Escolha um plano abaixo.',
      };
    }

    const portal = await getStripe().billingPortal.sessions.create({
      customer: subscription.stripeCustomerId,
      return_url: `${appUrl}/billing`,
    });
    portalUrl = portal.url;
  } catch (err) {
    console.error('[billing] portal error', err);
    return { success: false, error: 'Erro ao abrir o portal de assinatura. Tente novamente.' };
  }

  // redirect() lança NEXT_REDIRECT — manter FORA do try/catch.
  redirect(portalUrl);
}
