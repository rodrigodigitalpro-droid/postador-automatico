import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { ContentQueue } from '@/components/content-queue';

// Limite de regenerações por plano (hardcode — Phase 11 fará billing real)
const PLAN_LIMITS: Record<string, number> = {
  starter: 3,
  pro: 10,
  agency: Infinity,
};
const DEFAULT_PLAN = 'starter';

export default async function DashboardPage() {
  // Layout já valida sessão — relê apenas para verificar onboardingCompleted
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const user = session.user as typeof session.user & { onboardingCompleted?: boolean };
  const onboardingCompleted = user.onboardingCompleted ?? false;

  if (!onboardingCompleted) {
    redirect('/onboarding');
  }

  const userId = session.user.id;

  // Buscar contas sociais do usuário
  const userSocialAccounts = await db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.userId, userId));

  const hasNoSocialAccount = userSocialAccounts.length === 0;

  // Buscar publicações (mais recentes primeiro)
  const userPublications = hasNoSocialAccount
    ? []
    : await db
        .select()
        .from(publications)
        .where(eq(publications.userId, userId))
        .orderBy(desc(publications.createdAt));

  // Calcular uso de regenerações (usar primeira conta social ativa)
  const primaryAccount = userSocialAccounts.find((a) => a.isActive) ?? userSocialAccounts[0];
  const regenerationsUsed = primaryAccount?.regenerationsUsedThisMonth ?? 0;
  const regenerationLimit = PLAN_LIMITS[DEFAULT_PLAN] ?? 3;

  return (
    <div className="space-y-6">
      {/* Cabeçalho da página */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Fila de Conteúdo</h1>
          <p className="text-sm text-muted-foreground">
            Revise e aprove o conteúdo antes de publicar
          </p>
        </div>
      </div>

      {/* Fila de conteúdo */}
      <ContentQueue
        publications={userPublications}
        regenerationsUsed={regenerationsUsed}
        regenerationLimit={regenerationLimit}
        hasNoSocialAccount={hasNoSocialAccount}
      />
    </div>
  );
}
