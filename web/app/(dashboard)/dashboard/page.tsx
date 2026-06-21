import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { ContentQueue } from '@/components/content-queue';
import { ConnectInstagramButton } from '@/components/connect-instagram-button';
import { AutopilotModeCard } from '@/components/autopilot-mode-card';
import { ReadyStatusPanel } from '@/components/ready-status-panel';
import { ActivityFeed } from '@/components/activity-feed';
import { AutoRefresh } from '@/components/auto-refresh';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import Link from 'next/link';
import { getOrCreateSubscription } from '@/lib/stripe';
import { hasActiveAccess } from '@/lib/access';
import { regenerationLimit, toPlan } from '@/lib/plans';

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ ig?: string }>;
}) {
  const igStatus = (await searchParams).ig ?? null;
  // Layout já valida sessão — relê apenas para verificar onboardingCompleted
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const user = session.user as typeof session.user & { onboardingCompleted?: boolean };
  const onboardingCompleted = user.onboardingCompleted ?? false;

  if (!onboardingCompleted) {
    redirect('/onboarding');
  }

  const userId = session.user.id;

  // BILL-01 — garante que o usuário tenha uma subscription 'trial' (7 dias, sem cartão).
  // Criada no primeiro acesso ao dashboard se ainda não existir.
  const subscription = await getOrCreateSubscription(userId);
  const plan = toPlan(subscription.plan);
  // W-26 — paywall: sem plano ativo/trial válido, geração e publicação pausam.
  const entitled = hasActiveAccess(subscription);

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
  const regenLimit = regenerationLimit(plan);

  // W-04 — conexão em risco: conta desativada (token morto) ou token
  // expirando em <= 7 dias. O refresh automático cobre o caso normal; este
  // aviso é a rede de segurança visível quando a renovação não é possível.
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const accountInactive = Boolean(primaryAccount && !primaryAccount.isActive);
  const tokenExpiresSoon = Boolean(
    primaryAccount?.isActive &&
      primaryAccount.tokenExpiresAt &&
      primaryAccount.tokenExpiresAt.getTime() < Date.now() + SEVEN_DAYS_MS,
  );

  // ── Transparência da automação: dados para o painel de Status e o feed ──
  // Parse seguro de JSON-text das colunas de agenda (fallback gracioso).
  function parseJsonArray<T>(raw: string | null | undefined): T[] {
    if (!raw) return [];
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? (v as T[]) : [];
    } catch {
      return [];
    }
  }
  const scheduleDaysArr = parseJsonArray<number>(primaryAccount?.scheduleDays);
  const scheduleTimesArr = parseJsonArray<string>(primaryAccount?.scheduleTimes);
  // Redes ativas (alimenta o selo "Automação LIGADA" e a lista de redes).
  const connectedPlatforms = userSocialAccounts
    .filter((a) => a.isActive)
    .map((a) => a.platform);
  // Última publicação realmente publicada (publishedAt mais recente).
  const lastPublished = userPublications
    .filter((p) => p.status === 'published' && p.publishedAt)
    .sort(
      (a, b) => (b.publishedAt!.getTime() ?? 0) - (a.publishedAt!.getTime() ?? 0),
    )[0];
  const lastPublishedPlatform = lastPublished
    ? (() => {
        const arr = parseJsonArray<string>(lastPublished.targetPlatforms);
        return arr[0] ?? 'instagram';
      })()
    : null;

  return (
    <div className="space-y-6">
      {/* W-33 — atualiza a fila sozinha (sem F5) quando o motor gera um post. */}
      <AutoRefresh />

      {/* Cabeçalho da página */}
      <PageHeader
        eyebrow="Creator Studio"
        title="Fila de Conteúdo"
        description="Revise e aprove o conteúdo antes de publicar"
      />

      {/* W-26 — paywall: trial vencido / sem plano ativo. Painel segue
          navegável; geração e publicação automática estão pausadas. */}
      {!entitled && (
        <Alert className="border-brand/40 bg-brand/[0.06] [&>svg]:text-brand">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              Seu período de teste terminou (ou não há plano ativo). A geração e a
              publicação automática estão <strong>pausadas</strong> — suas contas e
              conteúdo seguem salvos e voltam ao assinar.
            </span>
            <Link
              href="/billing"
              className="font-semibold text-brand underline underline-offset-2"
            >
              Assinar para reativar
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {/* Aviso de conexão do Instagram (?ig=connected após o callback) */}
      {igStatus === 'connected' && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>
            Conta do Instagram conectada com sucesso!
          </AlertDescription>
        </Alert>
      )}

      {/* Botão de conectar quando ainda não há conta vinculada */}
      {hasNoSocialAccount && (
        <div className="flex justify-center">
          <ConnectInstagramButton />
        </div>
      )}

      {/* W-04 — conexão do Instagram em risco */}
      {(accountInactive || tokenExpiresSoon) && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              {accountInactive
                ? 'A conexão com o Instagram foi desativada (acesso expirado ou revogado). Reconecte para o autopilot voltar a publicar.'
                : 'O acesso ao Instagram expira em breve e não pôde ser renovado automaticamente. Reconecte para não interromper as publicações.'}
            </span>
            <ConnectInstagramButton />
          </AlertDescription>
        </Alert>
      )}

      {/* Modo de publicação do autopilot (v4.0 Sprint 2) */}
      {primaryAccount && (
        <AutopilotModeCard
          socialAccountId={primaryAccount.id}
          initialMode={primaryAccount.autoPublishMode}
        />
      )}

      {/* Status da automação: transparência real (selo honesto, horários de
          pico do nicho, próxima/última publicação, redes). Mostrado sempre que
          há conta e acesso — quando falta algo, lista o que falta. */}
      {primaryAccount && entitled && (
        <ReadyStatusPanel
          mode={primaryAccount.autoPublishMode}
          postsPerDay={primaryAccount.postsPerDay ?? 1}
          scheduleDays={scheduleDaysArr}
          scheduleTimes={scheduleTimesArr}
          niche={primaryAccount.nicho ?? null}
          connectedPlatforms={connectedPlatforms}
          hasPublications={userPublications.length > 0}
          lastPublishedAt={lastPublished?.publishedAt ?? null}
          lastPublishedPlatform={lastPublishedPlatform}
        />
      )}

      {/* Feed "O que o Postador fez" — últimas ações do motor, perto da fila. */}
      {primaryAccount && (
        <ActivityFeed publications={userPublications} />
      )}

      {/* Fila de conteúdo */}
      <ContentQueue
        publications={userPublications}
        regenerationsUsed={regenerationsUsed}
        regenerationLimit={regenLimit}
        hasNoSocialAccount={hasNoSocialAccount}
        connectedPlatforms={userSocialAccounts
          .filter((a) => a.isActive)
          .map((a) => a.platform)}
      />
    </div>
  );
}
