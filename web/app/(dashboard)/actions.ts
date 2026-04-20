'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq, and } from 'drizzle-orm';

// ============================================================
// CONSTANTES DE PLANO (hardcode — Phase 11 fará billing real)
// ============================================================
const PLAN_LIMITS: Record<string, number> = {
  starter: 3,
  pro: 10,
  agency: Infinity,
};
const DEFAULT_PLAN = 'starter';

// ============================================================
// HELPERS
// ============================================================

/**
 * Retorna o início do mês atual (meia-noite do dia 1) em UTC.
 */
function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Busca a publicação, valida que pertence ao usuário e a retorna.
 * Lança Error se não encontrada ou se ownership falhar.
 */
async function getOwnedPublication(publicationId: string, userId: string) {
  const [pub] = await db
    .select()
    .from(publications)
    .where(and(eq(publications.id, publicationId), eq(publications.userId, userId)))
    .limit(1);

  if (!pub) {
    throw new Error('Publicação não encontrada ou acesso negado');
  }
  return pub;
}

// ============================================================
// ACTION 1: updateCaption (CONT-02)
// ============================================================

const updateCaptionSchema = z.object({
  publicationId: z.string().min(1),
  caption: z
    .string()
    .min(1, 'A legenda não pode estar vazia')
    .max(2200, 'Legenda excede o limite de 2200 caracteres do Instagram'),
});

export type UpdateCaptionResult =
  | { success: true }
  | { success: false; error: string };

export async function updateCaption(rawData: unknown): Promise<UpdateCaptionResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = updateCaptionSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos' };
  }

  const { publicationId, caption } = parsed.data;
  const userId = session.user.id;

  try {
    await getOwnedPublication(publicationId, userId);

    await db
      .update(publications)
      .set({ caption, updatedAt: new Date() })
      .where(and(eq(publications.id, publicationId), eq(publications.userId, userId)));

    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}

// ============================================================
// ACTION 2: approvePublication (CONT-04)
// ============================================================

export type ApprovePublicationResult =
  | { success: true }
  | { success: false; error: string };

export async function approvePublication(publicationId: string): Promise<ApprovePublicationResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const userId = session.user.id;

  try {
    await getOwnedPublication(publicationId, userId);

    await db
      .update(publications)
      .set({ status: 'approved', updatedAt: new Date() })
      .where(and(eq(publications.id, publicationId), eq(publications.userId, userId)));

    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}

// ============================================================
// ACTION 3: requestRegeneration (CONT-03)
// ============================================================

export type RequestRegenerationResult =
  | { success: true; used: number; limit: number }
  | { success: false; error: string; limitReached?: boolean };

export async function requestRegeneration(publicationId: string): Promise<RequestRegenerationResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const userId = session.user.id;

  try {
    const pub = await getOwnedPublication(publicationId, userId);

    // Buscar socialAccount para verificar limite
    const [socialAccount] = await db
      .select()
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, pub.socialAccountId), eq(socialAccounts.userId, userId)))
      .limit(1);

    if (!socialAccount) {
      return { success: false, error: 'Conta social não encontrada' };
    }

    // Determinar plano (Phase 11 lerá do banco; por ora, usar DEFAULT_PLAN)
    const plan = DEFAULT_PLAN;
    const limit = PLAN_LIMITS[plan] ?? PLAN_LIMITS['starter']!;

    // Reset automático do contador se passou do início do mês atual
    const monthStart = startOfCurrentMonth();
    const needsReset =
      !socialAccount.regenerationsResetAt ||
      socialAccount.regenerationsResetAt < monthStart;

    let currentUsed = socialAccount.regenerationsUsedThisMonth;

    if (needsReset) {
      currentUsed = 0;
      await db
        .update(socialAccounts)
        .set({ regenerationsUsedThisMonth: 0, regenerationsResetAt: monthStart })
        .where(eq(socialAccounts.id, socialAccount.id));
    }

    // Verificar limite
    if (currentUsed >= limit) {
      return {
        success: false,
        error: 'Limite de gerações atingido para este mês',
        limitReached: true,
      };
    }

    // Marcar publicação como 'pending' (gerando) e incrementar contador
    await Promise.all([
      db
        .update(publications)
        .set({ status: 'pending', updatedAt: new Date() })
        .where(eq(publications.id, publicationId)),
      db
        .update(socialAccounts)
        .set({ regenerationsUsedThisMonth: currentUsed + 1 })
        .where(eq(socialAccounts.id, socialAccount.id)),
    ]);

    // NOTA: Trigger.dev task será chamado aqui quando a integração real for
    // configurada. Por ora, a publicação fica em status 'pending' e o contador
    // é incrementado. A integração real com tasks.trigger() será adicionada
    // quando as env vars TRIGGER_SECRET_KEY estiverem disponíveis.
    // Código placeholder para integração futura:
    // await tasks.trigger('pipeline-run', { publicationId, userId, socialAccountId: pub.socialAccountId });

    return { success: true, used: currentUsed + 1, limit };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}
