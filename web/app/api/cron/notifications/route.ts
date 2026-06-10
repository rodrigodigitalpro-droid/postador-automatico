import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { db } from '@/lib/db';
import { publications, subscriptions, users, socialAccounts } from '@/db/schema';
import { and, eq, isNull, gte, lte } from 'drizzle-orm';
import { sendPublicationFailureEmail, sendTrialEndingEmail } from '@/lib/email';

/**
 * Comparação em tempo constante — `!==` em strings retorna no primeiro byte
 * divergente, permitindo brute-force do segredo caractere a caractere via
 * side-channel de timing.
 */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ============================================================
// CRON: GET /api/cron/notifications  (Fase 12)
// Dispara emails de notificação de forma idempotente:
//   - NOTIF-01: publicações 'failed' com notificationSentAt IS NULL
//   - NOTIF-02: trials que expiram em <= 3 dias com trialReminderSentAt IS NULL
//
// DEPLOY: esta rota deve ser invocada por um cron (Vercel Cron ou
// Trigger.dev) com o header `Authorization: Bearer ${CRON_SECRET}`.
// A configuração do agendamento em produção é da Fase 13/deploy.
// ============================================================

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'cron não configurado' }, { status: 500 });
  }

  // Proteção: NUNCA executar sem o secret correto. Não logar o secret.
  // Comparação timing-safe (ver safeEqual acima).
  const authHeader = req.headers.get('authorization') ?? '';
  if (!safeEqual(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'não autorizado' }, { status: 401 });
  }

  let failuresSent = 0;
  let trialRemindersSent = 0;

  // ---- NOTIF-01: falhas de publicação ----
  // Join users (email do dono) e socialAccounts (username) numa só query.
  const failedRows = await db
    .select({
      publication: publications,
      userEmail: users.email,
      accountUsername: socialAccounts.platformUsername,
    })
    .from(publications)
    .innerJoin(users, eq(publications.userId, users.id))
    .leftJoin(socialAccounts, eq(publications.socialAccountId, socialAccounts.id))
    .where(
      and(eq(publications.status, 'failed'), isNull(publications.notificationSentAt)),
    );

  for (const row of failedRows) {
    try {
      await sendPublicationFailureEmail({
        to: row.userEmail,
        publication: row.publication,
        accountUsername: row.accountUsername,
      });
      // Marca após enviar — impede reenvio em execuções futuras.
      await db
        .update(publications)
        .set({ notificationSentAt: new Date() })
        .where(eq(publications.id, row.publication.id));
      failuresSent += 1;
    } catch (err) {
      // Best-effort: erro de um item não aborta o lote.
      console.error('[cron/notifications] falha ao enviar email de falha para publicação', row.publication.id, err);
    }
  }

  // ---- NOTIF-02: trials expirando em <= 3 dias ----
  const now = new Date();
  const threeDaysFromNow = new Date(now.getTime() + THREE_DAYS_MS);

  const trialRows = await db
    .select({
      subscription: subscriptions,
      userEmail: users.email,
    })
    .from(subscriptions)
    .innerJoin(users, eq(subscriptions.userId, users.id))
    .where(
      and(
        eq(subscriptions.status, 'trialing'),
        isNull(subscriptions.trialReminderSentAt),
        gte(subscriptions.trialEndsAt, now),
        lte(subscriptions.trialEndsAt, threeDaysFromNow),
      ),
    );

  for (const row of trialRows) {
    // trialEndsAt é não-nulo aqui (filtrado por gte/lte), mas o tipo é nullable.
    const trialEndsAt = row.subscription.trialEndsAt;
    if (!trialEndsAt) continue;
    try {
      await sendTrialEndingEmail({ to: row.userEmail, trialEndsAt });
      await db
        .update(subscriptions)
        .set({ trialReminderSentAt: new Date() })
        .where(eq(subscriptions.id, row.subscription.id));
      trialRemindersSent += 1;
    } catch (err) {
      console.error('[cron/notifications] falha ao enviar lembrete de trial para subscription', row.subscription.id, err);
    }
  }

  return NextResponse.json({ failuresSent, trialRemindersSent });
}
