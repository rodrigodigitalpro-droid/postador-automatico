import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';

export default async function DashboardPage() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user) {
    redirect('/login');
  }

  // Redirecionar para onboarding se ainda não concluído
  // onboardingCompleted é um additionalField do Better Auth — tipado via cast
  const onboardingCompleted =
    (session.user as typeof session.user & { onboardingCompleted?: boolean })
      .onboardingCompleted ?? false;

  if (!onboardingCompleted) {
    redirect('/onboarding');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Dashboard</h1>
        <p className="text-muted-foreground">
          Bem-vindo, {session.user.name || session.user.email}
        </p>
      </div>
      <div className="rounded-lg border p-6">
        <p className="text-sm text-muted-foreground">
          O conteúdo do dashboard será implementado nas fases seguintes:
          Fila de Conteúdo (Fase 09), Calendário (Fase 10), Histórico (Fase 12).
        </p>
      </div>
    </div>
  );
}
