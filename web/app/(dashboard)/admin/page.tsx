import { desc, eq, ilike, or, count } from 'drizzle-orm';
import { Users, CheckCircle2, Timer, XCircle } from 'lucide-react';
import { requireAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import { users, subscriptions } from '@/db/schema';
import { PageHeader } from '@/components/page-header';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { UsersTable, type AdminUserRow } from '@/components/admin/users-table';

export const metadata = {
  title: 'Admin — Postador Automático',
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

      <UsersTable
        rows={rows}
        page={page}
        pageSize={PAGE_SIZE}
        hasNext={rows.length === PAGE_SIZE}
        initialSearch={rawQuery}
      />
    </div>
  );
}
