import { withDerivedPlatforms } from '@/lib/platforms';
import { redirect } from 'next/navigation';
import { getSessionCached, getSubscriptionCached } from '@/lib/session';
import { db } from '@/lib/db';
import { publications, socialAccounts, publicationTargets, systemAlerts } from '@/db/schema';
import { eq, and, desc, inArray, or, isNull } from 'drizzle-orm';
import { CheckCircle2, AlertTriangle, Rocket } from 'lucide-react';
import { PublicationTimeline } from '@/components/publication-timeline';
import { ConnectInstagramButton } from '@/components/connect-instagram-button';
import { AutopilotModeCard } from '@/components/autopilot-mode-card';
import { ReadyStatusPanel } from '@/components/ready-status-panel';
import { SystemAlertsCard } from '@/components/system-alerts-card';
import { AutoRefresh } from '@/components/auto-refresh';
import { hasInFlightPublication } from '@/lib/auto-refresh-policy';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import Link from 'next/link';
import { hasActiveAccess } from '@/lib/access';
import { regenerationLimit, toPlan } from '@/lib/plans';
import { zernioPlatformsForUser } from '@/lib/platforms';
import { canSeeOperationalAlerts, redactAlertError } from '@/lib/alerts-scope';

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ ig?: string }>;
}) {
  const igStatus = (await searchParams).ig ?? null;
  // Layout já valida sessão — relê apenas para verificar onboardingCompleted
  const session = (await getSessionCached())!;
  const user = session.user as typeof session.user & { onboardingCompleted?: boolean };
  const onboardingCompleted = user.onboardingCompleted ?? false;

  if (!onboardingCompleted) {
    redirect('/onboarding');
  }

  const userId = session.user.id;

  // W-45 — os operacionais (user_id null) e o `error` cru só para admin
  // (ADMIN_EMAILS); antes vazavam para qualquer cliente logado.
  const seesOperationalAlerts = canSeeOperationalAlerts(session.user.email);

  // W-59 — assinatura, alertas e contas sociais são independentes entre si:
  // rodam em paralelo (antes eram 3 round-trips em série). A assinatura vem do
  // cache por request — o layout já a leu para o gate de suspensão (M-148).
  const [subscription, alertRows, userSocialAccounts] = await Promise.all([
    // BILL-01 — garante que o usuário tenha uma subscription 'trial' (7 dias, sem cartão).
    // Criada no primeiro acesso ao dashboard se ainda não existir.
    getSubscriptionCached(userId),
    // M-209 — alertas que o motor gravou (entregues por e-mail ou não).
    db
      .select({
        id: systemAlerts.id,
        createdAt: systemAlerts.createdAt,
        source: systemAlerts.source,
        severity: systemAlerts.severity,
        subject: systemAlerts.subject,
        deliveredVia: systemAlerts.deliveredVia,
        error: systemAlerts.error,
      })
      .from(systemAlerts)
      .where(
        seesOperationalAlerts
          ? or(eq(systemAlerts.userId, userId), isNull(systemAlerts.userId))
          : eq(systemAlerts.userId, userId),
      )
      .orderBy(desc(systemAlerts.createdAt))
      .limit(10)
      // M-244 — o card de alertas NUNCA derruba o dashboard. Caso real
      // (24/11/2026): o deploy entrou sem a migration 0021, a tabela não
      // existia e esta consulta, dentro do Promise.all, levava a página
      // inteira para a tela de erro. Sem a tabela, o card só fica vazio.
      .catch((err: unknown) => {
        console.error(
          '[dashboard] alertas indisponíveis — card vazio:',
          err instanceof Error ? err.message : String(err),
        );
        return [];
      }),
    // Buscar contas sociais do usuário
    db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.userId, userId)),
  ]);

  const plan = toPlan(subscription.plan);
  // W-26 — paywall: sem plano ativo/trial válido, geração e publicação pausam.
  const entitled = hasActiveAccess(subscription);
  const recentAlerts = alertRows.map((a) => redactAlertError(a, seesOperationalAlerts));

  const hasNoSocialAccount = userSocialAccounts.length === 0;
  // P1.11 — churn de 1ª sessão: o autopilot só liga com UMA rede CONECTADA e
  // ATIVA. "Sem conta ativa" cobre tanto zero contas quanto conta com token
  // morto (isActive=false). Dispara o empty-state proeminente com CTA de
  // conexão (o aviso W-04 abaixo cobre o caso específico de token expirado).
  const hasNoActiveSocialAccount = !userSocialAccounts.some((a) => a.isActive);

  // B9 — a query da timeline carregava TODAS as publicações do usuário, sem
  // limite. Com histórico grande isso cresce sem teto. Split em 2:
  //   (a) NÃO-terminais (fila viva: pending/approved/publishing/regenerating/
  //       draft) — SEM limite, pois a fila inteira precisa aparecer (um pending
  //       antigo aguardando OK não pode sumir por causa de um limite).
  //   (b) terminais (published/failed) — só os 12 mais recentes (o histórico
  //       completo tem sua própria página em /history).
  // A união alimenta a timeline; lastPublished tem query dedicada (ver abaixo).
  const NON_TERMINAL_STATUSES = [
    'pending',
    'approved',
    'publishing',
    'regenerating',
    'draft',
  ] as const;
  const TERMINAL_STATUSES = ['published', 'failed'] as const;
  const TERMINAL_LIMIT = 12;

  const [livePublications, terminalPublications] = hasNoSocialAccount
    ? [[], []]
    : await Promise.all([
        db
          .select()
          .from(publications)
          .where(
            and(
              eq(publications.userId, userId),
              inArray(publications.status, [...NON_TERMINAL_STATUSES]),
            ),
          )
          .orderBy(desc(publications.createdAt)),
        db
          .select()
          .from(publications)
          .where(
            and(
              eq(publications.userId, userId),
              inArray(publications.status, [...TERMINAL_STATUSES]),
            ),
          )
          .orderBy(desc(publications.createdAt))
          .limit(TERMINAL_LIMIT),
      ]);

  // União (a timeline reorganiza por bucket internamente; a ordem aqui é só a
  // base pro índice de targets). Mantém a fila viva antes do histórico.
  const userPublications = [...livePublications, ...terminalPublications];

  // P1.10 — destinos por rede das publicações da fila (publication_targets).
  // Uma query única por publicationId (sem API nova), indexada por publicação,
  // pra o card mostrar "Publicado em X de Y redes" quando alguma rede ficou de
  // fora. Só busca se há publicações (evita inArray com lista vazia).
  const pubIds = userPublications.map((p) => p.id);
  const targetRows =
    pubIds.length === 0
      ? []
      : await db
          .select({
            publicationId: publicationTargets.publicationId,
            platform: publicationTargets.platform,
            status: publicationTargets.status,
            failureReason: publicationTargets.failureReason,
          })
          .from(publicationTargets)
          .where(inArray(publicationTargets.publicationId, pubIds));

  const targetsByPublication: Record<
    string,
    { platform: string; status: string; failureReason: string | null }[]
  > = {};
  for (const t of targetRows) {
    (targetsByPublication[t.publicationId] ??= []).push({
      platform: t.platform,
      status: t.status,
      failureReason: t.failureReason,
    });
  }

  // Conta principal = o Instagram ativo (é a conta que gera o conteúdo; as
  // outras conexões são destinos). P-0009 (09/12/2026): pegar a primeira
  // ativa trazia o Threads, e o painel mostrava o modo e o nicho dele.
  const primaryAccount =
    userSocialAccounts.find((a) => a.isActive && a.platform === "instagram") ??
    userSocialAccounts.find((a) => a.isActive) ??
    userSocialAccounts[0];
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
  // M-142 — redes via ZERNIO (env do servidor) contam como conectadas no
  // seletor da aprovação (semi-auto: o dono adiciona POR POST).
  const activePlatforms = userSocialAccounts
    .filter((a) => a.isActive)
    .map((a) => a.platform);
  const connectedPlatforms = [
    ...new Set([
      ...activePlatforms,
      // M-175 — a Página do Facebook deriva da conexão do INSTAGRAM (mesmo
      // token Meta): IG conectado → facebook disponível no seletor.
      // M-199e — todas as derivadas do IG (Página do FB e Story), não só o FB.
      ...withDerivedPlatforms(activePlatforms).filter((p) => !activePlatforms.includes(p)),
      // Escopado ao dono do Zernio (review — cross-tenant).
      ...zernioPlatformsForUser(userId),
    ]),
  ];
  // Última publicação realmente publicada. Query DEDICADA (não derivada do
  // conjunto terminal de 12): um burst de 12+ falhas seguidas (ex.: token
  // morto) empurraria o último 'published' pra fora do limite e o painel
  // mentiria "Nenhuma publicação anterior" (pego em review do M-108).
  const [lastPublished] = hasNoSocialAccount
    ? [undefined]
    : await db
        .select({
          publishedAt: publications.publishedAt,
          targetPlatforms: publications.targetPlatforms,
        })
        .from(publications)
        .where(
          and(
            eq(publications.userId, userId),
            eq(publications.status, 'published'),
          ),
        )
        .orderBy(desc(publications.publishedAt))
        .limit(1);
  const lastPublishedPlatform = lastPublished
    ? (() => {
        const arr = parseJsonArray<string>(lastPublished.targetPlatforms);
        return arr[0] ?? 'instagram';
      })()
    : null;

  return (
    <div className="space-y-6">
      {/* W-33 — atualiza a fila sozinha (sem F5) quando o motor gera um post.
          W-60 — 15 s enquanto há publicação regenerando/publicando; 120 s parado. */}
      <AutoRefresh inFlight={hasInFlightPublication(livePublications)} />

      {/* Cabeçalho da página */}
      <PageHeader
        eyebrow="Creator Studio"
        title="Fila de Conteúdo"
        description="Revise e aprove o conteúdo antes de publicar"
      />

      {/* AUD-F4 (DUNNING) — pagamento falhou: aviso persistente e destrutivo.
          Fica sempre visível enquanto status === 'past_due' (o webhook do
          Stripe marca isso na 1ª cobrança falha). Sem plano ativo o paywall
          abaixo já pausa a automação; este alerta dá o CAMINHO de conserto. */}
      {subscription.status === 'past_due' && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              <strong>Pagamento falhou — atualize seu cartão.</strong> Enquanto o
              pagamento estiver pendente, as publicações automáticas ficam
              pausadas. Atualize seu meio de pagamento para reativar.
            </span>
            <Link
              href="/billing"
              className="font-semibold underline underline-offset-2"
            >
              Atualizar cartão
            </Link>
          </AlertDescription>
        </Alert>
      )}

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

      {/* P1.11 — EMPTY-STATE PROEMINENTE quando não há NENHUMA rede conectada e
          ativa: o dashboard poderia nascer eternamente vazio ("Nenhuma
          publicação ainda") sem caminho de saída → churn de 1ª sessão. Aqui o
          cliente entende que o autopilot só liga com uma rede conectada e tem o
          CTA direto pra conectar. (bloquear o skip do onboarding é decisão de
          produto pendente — pergunta aberta 3 da auditoria.) */}
      {hasNoActiveSocialAccount && (
        <div className="rounded-xl border border-brand/40 bg-brand/[0.06] p-6 text-center sm:p-8">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-brand/15 text-brand">
            <Rocket className="size-6" />
          </div>
          <h3 className="mt-4 font-heading text-lg font-bold">
            Conecte uma rede para ligar o autopilot
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            O Postador só começa a gerar e publicar conteúdo depois que você
            conecta pelo menos uma rede. Conecte seu Instagram agora — leva menos
            de um minuto.
          </p>
          <div className="mt-5 flex justify-center">
            <ConnectInstagramButton />
          </div>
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

      {/* M-209 — o que o motor tentou te dizer (entregue por e-mail ou não). */}
      {primaryAccount && <SystemAlertsCard alerts={recentAlerts} />}

      {/* M-63 — "O que o Postador fez" reorganizado: PASSADO · PRESENTE · FUTURO,
          com edição/cancelamento antecipado dos próximos posts. Substitui o
          antigo feed + fila por uma única linha de conteúdo. */}
      <PublicationTimeline
        publications={userPublications}
        regenerationsUsed={regenerationsUsed}
        regenerationLimit={regenLimit}
        hasNoSocialAccount={hasNoSocialAccount}
        connectedPlatforms={connectedPlatforms}
        targetsByPublication={targetsByPublication}
      />
    </div>
  );
}
