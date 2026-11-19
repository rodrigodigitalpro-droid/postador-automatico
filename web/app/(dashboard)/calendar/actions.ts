'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications } from '@/db/schema';
import { eq, and, ne, gte, lt, isNotNull, inArray, sql } from 'drizzle-orm';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { UserFacingError, toUserMessage } from '@/lib/action-error';

// ============================================================
// CONSTANTES DE LIMITE DE AGENDAMENTO
// ============================================================
const MAX_PER_DAY = 3;
const MAX_PER_MONTH = 21;

// G2-guarda-drag — só estes estados podem ser reagendados (ainda estão na fila
// viva). Também são os ÚNICOS que consomem os slots 3/dia e 21/mês: um post já
// publicado é histórico e não pode "gastar" um horário do mês.
const RESCHEDULABLE_STATUSES = ['pending', 'approved'] as const;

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
    throw new UserFacingError('Publicação não encontrada ou acesso negado');
  }
  return pub;
}

/**
 * Conta publicações agendadas do usuário num intervalo [from, to),
 * excluindo a própria publicação que está sendo reagendada.
 *
 * G2-guarda-drag — conta APENAS pending/approved contra os limites 3/dia e
 * 21/mês. Posts published/failed/publishing são histórico/terminais e não
 * ocupam slots: antes um dia cheio de posts já publicados barrava reagendar
 * um pending pra lá, o que era falso-positivo de limite.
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
        inArray(publications.status, [...RESCHEDULABLE_STATUSES]),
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

    // G2-guarda-drag — recusa reagendar posts fora da fila viva. Mensagens
    // distintas por estado (o usuário precisa saber POR QUÊ, não só "não pode"):
    //   publishing → em trânsito pro Instagram, mexer agora corromperia o envio;
    //   failed     → o caminho é regenerar (o motor cria uma linha nova), não reagendar;
    //   published  → é histórico imutável.
    if (!(RESCHEDULABLE_STATUSES as readonly string[]).includes(pub.status)) {
      const reason =
        pub.status === 'publishing'
          ? 'post em publicação — aguarde'
          : pub.status === 'failed'
            ? 'post com falha: regenere para reagendar'
            : pub.status === 'published'
              ? 'post já publicado não pode ser reagendado'
              : 'este post não pode ser reagendado no estado atual';
      return { success: false, error: reason };
    }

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
    return { success: false, error: toUserMessage(err, 'Não foi possível reagendar o post. Tente de novo.', 'reschedulePublication') };
  }
}

// NOTA (M-64): a antiga action updateScheduleMode (CAL-02) foi removida junto
// com o seletor "Modo de agendamento" do /calendar — ela só gravava a coluna
// social_accounts.modo_agendamento, que NENHUM código de produção consome (o
// autopilot real usa scheduleTimes/picos do nicho, definidos em /settings). A
// coluna permanece no schema (inócua) para não exigir migração de remoção.
