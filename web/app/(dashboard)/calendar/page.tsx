import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq, and, gte, lt, isNotNull } from 'drizzle-orm';
import { CalendarView } from '@/components/calendar-view';
import { ScheduleModeSelector } from '@/components/schedule-mode-selector';

type ScheduleMode = 'manual' | 'ia-sem-dados' | 'ia-com-dados';

function normalizeMode(value: string | null): ScheduleMode {
  return value === 'ia-sem-dados' || value === 'ia-com-dados' ? value : 'manual';
}

export default async function CalendarPage() {
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  // Mês visível inicial = mês atual (UTC).
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const monthStart = new Date(Date.UTC(year, month, 1));
  const monthEnd = new Date(Date.UTC(year, month + 1, 1));

  // Publicações agendadas do usuário no mês visível.
  const monthPublications = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        isNotNull(publications.scheduledFor),
        gte(publications.scheduledFor, monthStart),
        lt(publications.scheduledFor, monthEnd),
      ),
    );

  // Contas sociais do usuário (para o seletor de modo de agendamento).
  const userSocialAccounts = await db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.userId, userId));

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Creator Studio</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Calendário</h1>
        <p className="text-sm text-muted-foreground">
          Visualize e reorganize suas publicações agendadas. Arraste para outro dia para reagendar.
        </p>
      </div>

      {userSocialAccounts.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Modo de agendamento por conta</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {userSocialAccounts.map((account) => (
              <ScheduleModeSelector
                key={account.id}
                socialAccountId={account.id}
                accountLabel={account.platformUsername ?? account.platform}
                currentMode={normalizeMode(account.modoAgendamento)}
              />
            ))}
          </div>
        </section>
      )}

      <CalendarView
        publications={monthPublications}
        initialYear={year}
        initialMonth={month}
      />
    </div>
  );
}
