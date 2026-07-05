import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications } from '@/db/schema';
import { eq, and, gte, lt, isNotNull } from 'drizzle-orm';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import { CalendarView } from '@/components/calendar-view';

// G1-mes-server — o mês visível é DERIVADO DA URL (?y=YYYY&m=MM), não de state
// local do CalendarView. Assim navegar de mês re-executa o Server Component e
// re-busca as publicações do mês vizinho (antes a grade avançava mas os posts
// ficavam presos ao 1º SELECT, dando meses vizinhos sempre "vazios").
// searchParams em Next 15 é uma Promise — precisa de await antes de ler.
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ y?: string; m?: string }>;
}) {
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  // Mês visível: lido da URL com validação/clamp. Fallback = mês atual (UTC).
  // Constraint: y ∈ [2020, 2100], m ∈ [1, 12]. Fora disso (ou ausente/NaN) cai
  // no mês corrente — nunca renderiza um mês inválido nem quebra a grade.
  const params = await searchParams;
  const now = new Date();
  const rawYear = Number.parseInt(params.y ?? '', 10);
  const rawMonth = Number.parseInt(params.m ?? '', 10);
  const year =
    Number.isFinite(rawYear) && rawYear >= 2020 && rawYear <= 2100
      ? rawYear
      : now.getUTCFullYear();
  // m na URL é 1-12 (humano); internamente o mês é 0-11.
  const month =
    Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12
      ? rawMonth - 1
      : now.getUTCMonth();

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
        year={year}
        month={month}
      />
    </div>
  );
}
