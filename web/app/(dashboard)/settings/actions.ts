'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts, subscriptions, users, linkClicks } from '@/db/schema';
import { getStripe } from '@/lib/stripe';

// ============================================================
// W-01 — atualizar configurações da conta social pós-onboarding
// W-03 — exclusão de conta e dados (LGPD art. 18)
// ============================================================

const updateSettingsSchema = z.object({
  socialAccountId: z.string().min(1),
  nicho: z.string().trim().min(3).max(200),
  tom: z.enum(['formal', 'casual', 'inspirador', 'humoristico']),
  idioma: z.enum(['pt-BR', 'en-US', 'es-ES']),
  frequencia: z.coerce.number().int().min(1).max(7),
});

export type UpdateSettingsResult =
  | { success: true }
  | { success: false; error: string };

export async function updateAccountSettings(
  rawData: unknown,
): Promise<UpdateSettingsResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = updateSettingsSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Dados inválidos — revise os campos.' };
  }
  const { socialAccountId, nicho, tom, idioma, frequencia } = parsed.data;

  try {
    // Ownership embutido no WHERE (anti-IDOR, mesmo padrão das demais actions).
    const updated = await db
      .update(socialAccounts)
      .set({ nicho, tom, idioma, frequencia, updatedAt: new Date() })
      .where(
        and(
          eq(socialAccounts.id, socialAccountId),
          eq(socialAccounts.userId, session.user.id),
        ),
      )
      .returning({ id: socialAccounts.id });

    if (updated.length === 0) {
      return { success: false, error: 'Conta não encontrada ou acesso negado.' };
    }
    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}

export type DeleteAccountResult = { success: false; error: string };

/**
 * Exclui a conta do usuário e TODOS os seus dados (LGPD art. 18).
 *
 * Ordem: (1) cancela a assinatura Stripe (best-effort — a exclusão não pode
 * ficar refém do gateway); (2) anonimiza link_clicks (sem FK — não cascateia);
 * (3) deleta a linha de `user` — sessions/accounts/social_accounts/
 * publications/subscriptions/brand_strategies/comment_replies caem por
 * CASCADE. Em sucesso, redireciona para a home (sessão morta).
 */
export async function deleteMyAccount(): Promise<DeleteAccountResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  try {
    // (1) Stripe — best-effort.
    try {
      const [sub] = await db
        .select({ stripeSubscriptionId: subscriptions.stripeSubscriptionId })
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .limit(1);
      if (sub?.stripeSubscriptionId) {
        await getStripe().subscriptions.cancel(sub.stripeSubscriptionId);
      }
    } catch (stripeErr) {
      console.error('[settings] falha ao cancelar Stripe (seguindo com exclusão):', stripeErr);
    }

    // (2) link_clicks não tem FK — anonimizar referências ao usuário.
    await db
      .update(linkClicks)
      .set({ userId: null, socialAccountId: null, publicationId: null })
      .where(eq(linkClicks.userId, userId));

    // (3) Exclusão com CASCADE de todo o grafo de dados do usuário.
    await db.delete(users).where(eq(users.id, userId));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }

  redirect('/?conta=excluida');
}
