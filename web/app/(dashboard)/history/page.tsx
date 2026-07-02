import Link from 'next/link';
import { headers } from 'next/headers';
import { History as HistoryIcon } from 'lucide-react';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { and, eq, desc, gte, lt, sql } from 'drizzle-orm';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from '@/components/ui/tooltip';
import type { PublicationStatus } from '@/db/schema';

// P1.9 — acima disto, o motivo de falha é longo demais pra caber na célula:
// trunca e revela o texto completo num tooltip (hover/foco).
const REASON_TRUNCATE_AT = 60;

// ============================================================
// /history (Fase 12 — HIST-01 / HIST-02)
// Server Component: lista as publicações do usuário com data,
// formato, rede social, status (badge colorido), ordenado por data desc.
// Topo com métricas do mês: total publicado e taxa de sucesso.
//
// AUD-F9 — PAGINAÇÃO: a página carregava TODAS as publicações do usuário (custo
// linear no histórico → lenta e cara com o tempo). Agora pagina de PAGE_SIZE em
// PAGE_SIZE via ?page=N (offset), ordenando por created_at desc no BANCO (índice
// publications_user_id_idx). As MÉTRICAS do topo continuam sobre o mês INTEIRO
// (queries agregadas COUNT separadas — não dependem da página atual).
// ============================================================

/** AUD-F9 — publicações por página. */
const PAGE_SIZE = 50;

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

export default async function HistoryPage({
  searchParams,
}: {
  // AUD-F9 — Next 15: searchParams é assíncrono. ?page=N (base 0) controla a fatia.
  searchParams: Promise<{ page?: string }>;
}) {
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  // AUD-F9 — página atual (>=0, tolerante a lixo no query string).
  const params = await searchParams;
  const parsedPage = Number.parseInt(params.page ?? '0', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 0;

  // AUD-F9 — página de publicações do usuário + plataforma (join), ordenada por
  // created_at desc no BANCO. Buscamos PAGE_SIZE+1 pra saber se HÁ próxima página
  // sem um COUNT extra (o registro a mais é descartado da renderização).
  const pageRows = await db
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
    .where(eq(publications.userId, userId))
    .orderBy(desc(publications.createdAt))
    .limit(PAGE_SIZE + 1)
    .offset(page * PAGE_SIZE);

  const hasNextPage = pageRows.length > PAGE_SIZE;
  const rows = hasNextPage ? pageRows.slice(0, PAGE_SIZE) : pageRows;

  // Ordenação DENTRO da página por data efetiva desc (em memória — a data efetiva
  // published>scheduled>created é derivada e pode divergir de created_at).
  const sorted = rows
    .map((r) => ({ ...r, date: effectiveDate(r) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());

  // ---- HIST-02: métricas do mês corrente ----
  // AUD-F9 — agora agregadas no BANCO (COUNT) sobre o mês inteiro, não sobre a
  // página carregada — assim as métricas continuam corretas com a paginação.
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  // Publicados no mês: status='published' E published_at no mês.
  const [publishedRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        eq(publications.status, 'published'),
        gte(publications.publishedAt, monthStart),
        lt(publications.publishedAt, monthEnd),
      ),
    );
  const publishedThisMonth = publishedRow?.n ?? 0;

  // Falhas no mês: status='failed' E COALESCE(published_at, scheduled_for,
  // created_at) no mês — espelha a data efetiva usada na versão em memória.
  const failedEffective = sql`coalesce(${publications.publishedAt}, ${publications.scheduledFor}, ${publications.createdAt})`;
  const [failedRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        eq(publications.status, 'failed'),
        gte(failedEffective, monthStart),
        lt(failedEffective, monthEnd),
      ),
    );
  const failedThisMonth = failedRow?.n ?? 0;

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
          <h3 className="text-lg font-bold text-center mt-4">
            {/* AUD-F9 — página > 0 vazia = passou do fim (não é histórico vazio). */}
            {page > 0 ? 'Nada mais para mostrar' : 'Nenhuma publicação ainda'}
          </h3>
          <p className="text-sm text-muted-foreground text-center mt-2 max-w-sm">
            {page > 0
              ? 'Você chegou ao fim do histórico.'
              : 'Quando seu conteúdo for publicado ou agendado, ele aparecerá aqui.'}
          </p>
          {page > 0 && (
            <Link
              href={`/history?page=${page - 1}`}
              className="mt-4 inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
            >
              ← Página anterior
            </Link>
          )}
        </div>
      ) : (
        <TooltipProvider>
        <div className="rounded-lg border bg-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="px-4 py-2 font-medium">Formato</th>
                <th className="px-4 py-2 font-medium">Rede social</th>
                <th className="px-4 py-2 font-medium">Status</th>
                {/* P1.9 — coluna Motivo: por que uma publicação falhou. */}
                <th className="px-4 py-2 font-medium">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((pub) => {
                const status = pub.status as PublicationStatus;
                // P1.9 — motivo só interessa quando falhou; nos demais status
                // a célula fica vazia ("—") pra não poluir.
                const reason =
                  status === 'failed' ? pub.failureReason?.trim() || null : null;
                const isLong = reason ? reason.length > REASON_TRUNCATE_AT : false;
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
                    {/* P1.9 — célula Motivo: mostra o failureReason quando falhou.
                        Longo → trunca e revela completo no tooltip (hover/foco). */}
                    <td className="max-w-[280px] px-4 py-3 align-top text-xs text-destructive">
                      {reason ? (
                        isLong ? (
                          <Tooltip>
                            <TooltipTrigger>
                              <span className="block cursor-help truncate">
                                {reason.slice(0, REASON_TRUNCATE_AT)}…
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[320px] whitespace-pre-wrap text-left">
                              {reason}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <span className="block whitespace-pre-wrap">{reason}</span>
                        )
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* AUD-F9 — rodapé de paginação: Anterior/Próxima via ?page=N. Só aparece
            quando há mais de uma página (page>0 OU existe próxima). */}
        {(page > 0 || hasNextPage) && (
          <div className="mt-4 flex items-center justify-between">
            {page > 0 ? (
              <Link
                href={`/history?page=${page - 1}`}
                className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
              >
                ← Anterior
              </Link>
            ) : (
              <span />
            )}
            <span className="text-xs text-muted-foreground">Página {page + 1}</span>
            {hasNextPage ? (
              <Link
                href={`/history?page=${page + 1}`}
                className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
              >
                Próxima página →
              </Link>
            ) : (
              <span />
            )}
          </div>
        )}
        </TooltipProvider>
      )}
    </div>
  );
}
