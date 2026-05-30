'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq, and, ne, gte, lt, isNotNull, sql } from 'drizzle-orm';

// ============================================================
// CONSTANTES DE LIMITE DE AGENDAMENTO
// ============================================================
const MAX_PER_DAY = 3;
const MAX_PER_MONTH = 21;

const SCHEDULE_MODES = ['manual', 'ia-sem-dados', 'ia-com-dados'] as const;

// ============================================================
// HELPERS
// ============================================================

/** Início do dia (meia-noite UTC) da data fornecida. */
function startOfDayUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Início do dia seguinte (meia-noite UTC). */
function startOfNextDayUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

/** Início do mês (dia 1, meia-noite UTC) da data fornecida. */
function startOfMonthUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/** Início do mês seguinte (meia-noite UTC). */
function startOfNextMonthUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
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

/**
 * Conta publicações agendadas do usuário num intervalo [from, to),
 * excluindo a própria publicação que está sendo reagendada.
 */
async function countScheduled(
  userId: string,
  from: Date,
  to: Date,
  excludePublicationId: string,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`cast(count(*) as int)` })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        ne(publications.id, excludePublicationId),
        isNotNull(publications.scheduledFor),
        gte(publications.scheduledFor, from),
        lt(publications.scheduledFor, to),
      ),
    );
  return row?.count ?? 0;
}

// ============================================================
// ACTION 1: reschedulePublication (CAL-01)
// ============================================================

const rescheduleSchema = z.object({
  publicationId: z.string().min(1),
  // ISO date string (data alvo). Apenas o dia é usado; o horário original é preservado.
  newDate: z.string().min(1),
});

export type ReschedulePublicationResult =
  | { success: true; scheduledFor: string }
  | { success: false; error: string };

export async function reschedulePublication(
  rawData: unknown,
): Promise<ReschedulePublicationResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = rescheduleSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos' };
  }

  const target = new Date(parsed.data.newDate);
  if (Number.isNaN(target.getTime())) {
    return { success: false, error: 'Data inválida' };
  }

  const { publicationId } = parsed.data;
  const userId = session.user.id;

  try {
    const pub = await getOwnedPublication(publicationId, userId);

    // Preservar o horário original (hora/minuto/segundo) ao mudar só o dia.
    // Usa o horário de scheduledFor existente; se não houver, usa meia-noite UTC.
    const original = pub.scheduledFor ?? startOfDayUTC(target);
    const newScheduledFor = new Date(
      Date.UTC(
        target.getUTCFullYear(),
        target.getUTCMonth(),
        target.getUTCDate(),
        original.getUTCHours(),
        original.getUTCMinutes(),
        original.getUTCSeconds(),
        original.getUTCMilliseconds(),
      ),
    );

    // Regra 3/dia: contar publicações já agendadas para o dia destino (exceto a própria).
    const dayCount = await countScheduled(
      userId,
      startOfDayUTC(newScheduledFor),
      startOfNextDayUTC(newScheduledFor),
      publicationId,
    );
    if (dayCount >= MAX_PER_DAY) {
      return {
        success: false,
        error: `Limite de ${MAX_PER_DAY} publicações por dia atingido para esta data`,
      };
    }

    // Regra 21/mês: contar publicações já agendadas para o mês destino (exceto a própria).
    const monthCount = await countScheduled(
      userId,
      startOfMonthUTC(newScheduledFor),
      startOfNextMonthUTC(newScheduledFor),
      publicationId,
    );
    if (monthCount >= MAX_PER_MONTH) {
      return {
        success: false,
        error: `Limite de ${MAX_PER_MONTH} publicações por mês atingido`,
      };
    }

    await db
      .update(publications)
      .set({ scheduledFor: newScheduledFor, updatedAt: new Date() })
      .where(and(eq(publications.id, publicationId), eq(publications.userId, userId)));

    revalidatePath('/calendar');
    return { success: true, scheduledFor: newScheduledFor.toISOString() };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}

// ============================================================
// ACTION 2: updateScheduleMode (CAL-02)
// ============================================================

const updateScheduleModeSchema = z.object({
  socialAccountId: z.string().min(1),
  modo: z.enum(SCHEDULE_MODES),
});

export type UpdateScheduleModeResult =
  | { success: true; modo: (typeof SCHEDULE_MODES)[number] }
  | { success: false; error: string };

export async function updateScheduleMode(
  rawData: unknown,
): Promise<UpdateScheduleModeResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = updateScheduleModeSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos' };
  }

  const { socialAccountId, modo } = parsed.data;
  const userId = session.user.id;

  try {
    // Ownership check: a conta social precisa pertencer ao usuário da sessão.
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, socialAccountId), eq(socialAccounts.userId, userId)))
      .limit(1);

    if (!account) {
      return { success: false, error: 'Conta social não encontrada ou acesso negado' };
    }

    await db
      .update(socialAccounts)
      .set({ modoAgendamento: modo, updatedAt: new Date() })
      .where(and(eq(socialAccounts.id, socialAccountId), eq(socialAccounts.userId, userId)));

    revalidatePath('/calendar');
    return { success: true, modo };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return { success: false, error: message };
  }
}
