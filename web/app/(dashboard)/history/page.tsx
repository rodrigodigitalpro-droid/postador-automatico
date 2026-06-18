import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { History as HistoryIcon } from 'lucide-react';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { Badge } from '@/components/ui/badge';
import type { PublicationStatus } from '@/db/schema';

// ============================================================
// /history (Fase 12 — HIST-01 / HIST-02)
// Server Component: lista TODAS as publicações do usuário com data,
// formato, rede social, status (badge colorido), ordenado por data desc.
// Topo com métricas do mês: total publicado e taxa de sucesso.
// ============================================================

const STATUS_LABEL: Record<PublicationStatus, string> = {
  draft: 'Rascunho',
  pending: 'Pendente',
  approved: 'Aprovado',
  publishing: 'Publicando...',
  published: 'Publicado',
  failed: 'Falhou',
  regenerating: 'Gerando...',
};

// Verde=published, vermelho=failed, amarelo=pending/draft (e demais).
const STATUS_VARIANT: Record<PublicationStatus, 'secondary' | 'default' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  pending: 'secondary',
  approved: 'default',
  publishing: 'default',
  published: 'default',
  failed: 'destructive',
  regenerating: 'secondary',
};

// Classes de cor por status (mapeamento explícito de cores pedido na spec).
const STATUS_CLASS: Record<PublicationStatus, string> = {
  draft: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  pending: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  approved: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  publishing: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  published: 'bg-green-500/15 text-green-700 dark:text-green-400',
  failed: 'bg-red-500/15 text-red-700 dark:text-red-400',
  regenerating: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
};

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
};

function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Data relevante para exibição e ordenação: published > scheduled > created. */
function effectiveDate(pub: { publishedAt: Date | null; scheduledFor: Date | null; createdAt: Date }): Date {
  return pub.publishedAt ?? pub.scheduledFor ?? pub.createdAt;
}

export default async function HistoryPage() {
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  // TODAS as publicações do usuário + plataforma da conta social (join).
  const rows = await db
    .select({
      id: publications.id,
      format: publications.format,
      status: publications.status,
      publishedAt: publications.publishedAt,
      scheduledFor: publications.scheduledFor,
      createdAt: publications.createdAt,
      failureReason: publications.failureReason,
      platform: socialAccounts.platform,
      platformUsername: socialAccounts.platformUsername,
    })
    .from(publications)
    .leftJoin(socialAccounts, eq(publications.socialAccountId, socialAccounts.id))
    .where(eq(publications.userId, userId));

  // Ordenação por data efetiva desc (em memória — datas derivadas).
  const sorted = rows
    .map((r) => ({ ...r, date: effectiveDate(r) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());

  // ---- HIST-02: métricas do mês corrente ----
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  const isInCurrentMonth = (d: Date | null): boolean =>
    d !== null && d >= monthStart && d < monthEnd;

  const publishedThisMonth = rows.filter(
    (r) => r.status === 'published' && isInCurrentMonth(r.publishedAt),
  ).length;
  const failedThisMonth = rows.filter(
    (r) => r.status === 'failed' && isInCurrentMonth(r.publishedAt ?? r.scheduledFor ?? r.createdAt),
  ).length;

  const denominator = publishedThisMonth + failedThisMonth;
  const successRate = denominator === 0 ? null : Math.round((publishedThisMonth / denominator) * 100);

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Crescimento</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Histórico</h1>
        <p className="text-sm text-muted-foreground">
          Todas as suas publicações: publicadas, falhas e agendadas.
        </p>
      </div>

      {/* ---- HIST-02: cards de métricas ---- */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground">Publicado neste mês</p>
          <p className="mt-1 text-3xl font-bold">{publishedThisMonth}</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground">Taxa de sucesso (mês)</p>
          <p className="mt-1 text-3xl font-bold">
            {successRate === null ? '—' : `${successRate}%`}
          </p>
          {successRate === null && (
            <p className="text-xs text-muted-foreground mt-1">
              Sem publicações concluídas neste mês ainda.
            </p>
          )}
        </div>
      </div>

      {/* ---- HIST-01: lista ---- */}
      {sorted.length === 0 ? (
        <div className="flex flex-col items-center py-16">
          <HistoryIcon className="size-12 text-muted-foreground" />
          <h3 className="text-lg font-bold text-center mt-4">Nenhuma publicação ainda</h3>
          <p className="text-sm text-muted-foreground text-center mt-2 max-w-sm">
            Quando seu conteúdo for publicado ou agendado, ele aparecerá aqui.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border bg-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="px-4 py-2 font-medium">Formato</th>
                <th className="px-4 py-2 font-medium">Rede social</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((pub) => {
                const status = pub.status as PublicationStatus;
                return (
                  <tr key={pub.id} className="border-b last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(pub.date)}</td>
                    <td className="px-4 py-3">{FORMAT_LABEL[pub.format] ?? pub.format}</td>
                    <td className="px-4 py-3">
                      {pub.platformUsername ?? pub.platform ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={STATUS_VARIANT[status] ?? 'secondary'} className={STATUS_CLASS[status]}>
                        {STATUS_LABEL[status] ?? status}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
