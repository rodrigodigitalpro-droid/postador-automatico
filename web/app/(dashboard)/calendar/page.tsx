import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications } from '@/db/schema';
import { eq, and, gte, lt, isNotNull } from 'drizzle-orm';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import { CalendarView } from '@/components/calendar-view';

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

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Creator Studio</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Calendário</h1>
        <p className="text-sm text-muted-foreground">
          Visualize e reorganize suas publicações agendadas. Arraste para outro dia para reagendar.
        </p>
      </div>

      {/* M-64 — os horários do piloto automático são definidos num ÚNICO lugar
          (Configurações → Agenda do piloto automático). Aqui só visualiza/reagenda.
          Isso aposenta o antigo seletor "Modo de agendamento" que não estava
          ligado ao motor (evita dois controles divergentes e promessa falsa). */}
      <div className="flex items-start gap-3 rounded-lg border border-border/60 bg-card/40 p-4">
        <CalendarClock className="mt-0.5 size-4 shrink-0 text-iris" />
        <p className="text-sm text-muted-foreground">
          Os horários de publicação são definidos em{' '}
          <Link
            href="/settings"
            className="font-medium text-brand underline underline-offset-2"
          >
            Configurações → Agenda do piloto automático
          </Link>{' '}
          (picos de audiência automáticos ou horários fixos seus). Aqui você
          visualiza o que está agendado e arrasta um post para reagendá-lo.
        </p>
      </div>

      <CalendarView
        publications={monthPublications}
        initialYear={year}
        initialMonth={month}
      />
    </div>
  );
}
