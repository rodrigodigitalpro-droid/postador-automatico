import { desc, eq, ilike, or, and, count, isNotNull, lt, gt, sql } from 'drizzle-orm';
import { Users, CheckCircle2, Timer, XCircle } from 'lucide-react';
import { requireAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import {
  users,
  subscriptions,
  socialAccounts,
  publications,
  publicationTargets,
} from '@/db/schema';
import { PageHeader } from '@/components/page-header';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { UsersTable, type AdminUserRow } from '@/components/admin/users-table';
import {
  TokenIssuesTable,
  RecentFailuresTable,
  type TokenIssueRow,
  type RecentFailureRow,
} from '@/components/admin/ops-tables';
import { ConversionFunnel } from '@/components/admin/conversion-funnel';
import { computeFunnel } from '@/lib/funnel';

export const metadata = {
  title: 'Admin', // W-54 — sufixo vem do title.template do layout
};

const PAGE_SIZE = 50;

// ============================================================
// W-42 — /admin: painel administrativo SOMENTE LEITURA.
//
// SEGURANÇA: requireAdmin() é chamado ANTES de QUALQUER query de dados de
// outros usuários. Não-admin é redirecionado para /dashboard sem ver nada
// (e sem revelar que a rota existe). NÃO selecionamos IDs do Stripe pra UI.
// ============================================================

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  // ── TRAVA AUTORITATIVA — antes de tocar em qualquer dado de usuário. ──
  await requireAdmin();

  const params = await searchParams;
  const rawQuery = (params.q ?? '').trim().slice(0, 120);
  const pageParam = Number.parseInt(params.page ?? '0', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 0;
  const offset = page * PAGE_SIZE;

  // Filtro opcional de busca por nome/e-mail (ILIKE, case-insensitive).
  // Escapa metacaracteres LIKE (\ % _) pra busca literal — sem wildcard injection.
  const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
  const q = escapeLike(rawQuery);
  const searchFilter = rawQuery
    ? or(
        ilike(users.name, `%${q}%`),
        ilike(users.email, `%${q}%`),
      )
    : undefined;

  // Página de usuários + subscription (LEFT JOIN — pode não haver linha).
  // NÃO selecionamos stripeCustomerId/stripeSubscriptionId (sem PII de pagamento na UI).
  const rowsRaw = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      emailVerified: users.emailVerified,
      createdAt: users.createdAt,
      plan: subscriptions.plan,
      status: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
    })
    .from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id))
    .where(searchFilter)
    .orderBy(desc(users.createdAt))
    .limit(PAGE_SIZE)
    .offset(offset);

  // Contadores globais (não dependem da paginação nem da busca):
  // total de usuários + total por status de assinatura.
  const [{ value: totalUsers }] = await db
    .select({ value: count() })
    .from(users);

  const statusCountsRaw = await db
    .select({ status: subscriptions.status, value: count() })
    .from(subscriptions)
    .groupBy(subscriptions.status);

  const statusCounts: Record<string, number> = {};
  for (const r of statusCountsRaw) {
    if (r.status) statusCounts[r.status] = r.value;
  }

  // ============================================================
  // W-58 — Funil de conversão (sem analytics externo): UMA query agregada
  // sobre `user`, com as condições em CASCATA (cada etapa exige as
  // anteriores). EXISTS por usuário evita contar o mesmo usuário 2x.
  //   conta social ativa  = social_accounts.is_active = true
  //   publicação          = publications.status = 'published'
  //   assinatura ativa    = subscriptions.status = 'active' (pago; trial não)
  // ============================================================
  const hasSocial = sql`exists (select 1 from ${socialAccounts} where ${socialAccounts.userId} = ${users.id} and ${socialAccounts.isActive} = true)`;
  const hasPublished = sql`exists (select 1 from ${publications} where ${publications.userId} = ${users.id} and ${publications.status} = 'published')`;
  const hasActiveSub = sql`exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${users.id} and ${subscriptions.status} = 'active')`;
  const s1 = sql`${users.emailVerified} = true`;
  const s2 = sql`${s1} and ${users.onboardingCompleted} = true`;
  const s3 = sql`${s2} and ${hasSocial}`;
  const s4 = sql`${s3} and ${hasPublished}`;
  const s5 = sql`${s4} and ${hasActiveSub}`;
  const [funnelRaw] = await db
    .select({
      signup: count(),
      emailVerified: sql<number>`count(*) filter (where ${s1})`.mapWith(Number),
      onboarded: sql<number>`count(*) filter (where ${s2})`.mapWith(Number),
      socialConnected: sql<number>`count(*) filter (where ${s3})`.mapWith(Number),
      published: sql<number>`count(*) filter (where ${s4})`.mapWith(Number),
      subscribed: sql<number>`count(*) filter (where ${s5})`.mapWith(Number),
    })
    .from(users);
  const funnelSteps = computeFunnel(funnelRaw ?? {});

  // ============================================================
  // G7-admin-ops — 2 seções operacionais SOMENTE LEITURA (100% via Neon).
  // Janelas temporais calculadas em JS (Date), não com now() do SQL, para o
  // corte de "7 dias" ficar explícito e testável.
  // ============================================================
  const now = new Date();
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const in7Days = new Date(now.getTime() + SEVEN_DAYS_MS);
  const sevenDaysAgo = new Date(now.getTime() - SEVEN_DAYS_MS);

  // (a) Tokens com problema: socialAccounts JOIN users.
  //   tokenExpiresAt IS NOT NULL AND (tokenExpiresAt < now+7d OR isActive=false).
  //   • O IS NOT NULL já EXCLUI o YouTube (grava tokenExpiresAt null de propósito).
  //   • Inclui JÁ-VENCIDOS e contas DESATIVADAS — "já parou" é mais urgente que
  //     "vai parar", então essas contas precisam aparecer no topo da lista.
  const tokenIssuesRaw = await db
    .select({
      userName: users.name,
      userEmail: users.email,
      platform: socialAccounts.platform,
      tokenExpiresAt: socialAccounts.tokenExpiresAt,
      isActive: socialAccounts.isActive,
    })
    .from(socialAccounts)
    .innerJoin(users, eq(users.id, socialAccounts.userId))
    .where(
      and(
        isNotNull(socialAccounts.tokenExpiresAt),
        or(
          lt(socialAccounts.tokenExpiresAt, in7Days),
          eq(socialAccounts.isActive, false),
        ),
      ),
    )
    .orderBy(socialAccounts.tokenExpiresAt);

  const tokenIssues: TokenIssueRow[] = tokenIssuesRaw.map((r) => {
    const exp = r.tokenExpiresAt instanceof Date ? r.tokenExpiresAt : null;
    return {
      userName: r.userName,
      userEmail: r.userEmail,
      platform: r.platform,
      tokenExpiresAt: exp ? exp.toISOString() : null,
      isActive: r.isActive,
      expired: exp ? exp.getTime() < now.getTime() : false,
    };
  });

  // (b) Falhas recentes (7d): UNIÃO de duas fontes (a falha por rede vive em
  //   publication_targets, e publications.failureReason pode ser null).
  //   1) publications status='failed' AND updatedAt > now-7d (falha geral)
  //   2) publication_targets status='failed', escopada pela publicação recente
  //      (JOIN publications p/ formato/usuário; motivo específico da rede)
  const [pubFailuresRaw, targetFailuresRaw] = await Promise.all([
    db
      .select({
        userName: users.name,
        userEmail: users.email,
        format: publications.format,
        reason: publications.failureReason,
        failedAt: publications.updatedAt,
      })
      .from(publications)
      .innerJoin(users, eq(users.id, publications.userId))
      .where(
        and(
          eq(publications.status, 'failed'),
          gt(publications.updatedAt, sevenDaysAgo),
        ),
      )
      .orderBy(desc(publications.updatedAt))
      .limit(100),
    db
      .select({
        userName: users.name,
        userEmail: users.email,
        format: publications.format,
        platform: publicationTargets.platform,
        reason: publicationTargets.failureReason,
        failedAt: publicationTargets.publishedAt,
        createdAt: publicationTargets.createdAt,
        pubUpdatedAt: publications.updatedAt,
      })
      .from(publicationTargets)
      .innerJoin(publications, eq(publications.id, publicationTargets.publicationId))
      .innerJoin(users, eq(users.id, publications.userId))
      .where(
        and(
          eq(publicationTargets.status, 'failed'),
          gt(publications.updatedAt, sevenDaysAgo),
        ),
      )
      .orderBy(desc(publications.updatedAt))
      .limit(100),
  ]);

  const toIso = (d: unknown): string | null =>
    d instanceof Date ? d.toISOString() : typeof d === 'string' ? d : null;

  const recentFailures: RecentFailureRow[] = [
    ...pubFailuresRaw.map((r) => ({
      userName: r.userName,
      userEmail: r.userEmail,
      format: r.format,
      platform: null,
      reason: r.reason,
      failedAt: toIso(r.failedAt),
    })),
    ...targetFailuresRaw.map((r) => ({
      userName: r.userName,
      userEmail: r.userEmail,
      format: r.format,
      platform: r.platform,
      reason: r.reason,
      // publication_targets não carimba updatedAt na falha: usa publishedAt se
      // houver, senão createdAt do target, como aproximação da data da falha.
      failedAt: toIso(r.failedAt) ?? toIso(r.createdAt),
    })),
  ].sort((a, b) => {
    // Mais recente primeiro (falhas sem data caem pro fim).
    const ta = a.failedAt ? new Date(a.failedAt).getTime() : 0;
    const tb = b.failedAt ? new Date(b.failedAt).getTime() : 0;
    return tb - ta;
  });

  const rows: AdminUserRow[] = rowsRaw.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    emailVerified: r.emailVerified,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
    plan: r.plan ?? null,
    status: r.status ?? null,
    trialEndsAt:
      r.trialEndsAt instanceof Date ? r.trialEndsAt.toISOString() : (r.trialEndsAt as string | null),
    currentPeriodEnd:
      r.currentPeriodEnd instanceof Date
        ? r.currentPeriodEnd.toISOString()
        : (r.currentPeriodEnd as string | null),
  }));

  const stats = [
    { label: 'Usuários', value: totalUsers, icon: Users },
    { label: 'Ativos', value: statusCounts.active ?? 0, icon: CheckCircle2 },
    { label: 'Em teste', value: statusCounts.trialing ?? 0, icon: Timer },
    {
      label: 'Cancelados',
      value: (statusCounts.canceled ?? 0) + (statusCounts.past_due ?? 0),
      icon: XCircle,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Interno"
        title="Admin"
        description="Visão somente-leitura de todos os usuários e suas assinaturas."
      />

      {/* Contadores no topo */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <Card key={label} size="sm">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="text-sm text-muted-foreground">{label}</CardTitle>
              <Icon className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <span className="font-heading text-2xl font-bold">{value}</span>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* W-58 — funil de conversão (contagens agregadas, sem PII). */}
      <ConversionFunnel steps={funnelSteps} />

      <UsersTable
        rows={rows}
        page={page}
        pageSize={PAGE_SIZE}
        hasNext={rows.length === PAGE_SIZE}
        initialSearch={rawQuery}
      />

      {/* G7-admin-ops — seções operacionais somente-leitura (via Neon). */}
      <TokenIssuesTable rows={tokenIssues} />
      <RecentFailuresTable rows={recentFailures} />
    </div>
  );
}
