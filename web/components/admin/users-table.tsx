'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PLANS, toPlan } from '@/lib/plans';

// ============================================================
// W-42 — Tabela de usuários do painel Admin (SOMENTE LEITURA).
// Sem botões de ação. Busca por nome/e-mail + paginação (prev/next por
// offset). A trava real é o requireAdmin() na rota — este componente só
// renderiza dados já filtrados/autorizados pelo servidor.
// ============================================================

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: string; // ISO — formatado no servidor já seria possível, mas mantemos cru
  plan: string | null;
  status: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  trialing: 'Em teste',
  active: 'Ativo',
  canceled: 'Cancelado',
  past_due: 'Pagamento pendente',
};

function statusVariant(
  status: string | null,
): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case 'active':
      return 'default';
    case 'trialing':
      return 'secondary';
    case 'past_due':
      return 'destructive';
    case 'canceled':
      return 'outline';
    default:
      return 'outline';
  }
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
}

interface UsersTableProps {
  rows: AdminUserRow[];
  page: number;
  pageSize: number;
  /** true se há mais uma página adiante (rows.length === pageSize). */
  hasNext: boolean;
  initialSearch: string;
}

export function UsersTable({
  rows,
  page,
  pageSize,
  hasNext,
  initialSearch,
}: UsersTableProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(initialSearch);

  function pushParams(next: { q?: string; page?: number }) {
    const params = new URLSearchParams(searchParams.toString());
    if (next.q !== undefined) {
      if (next.q.trim()) params.set('q', next.q.trim());
      else params.delete('q');
    }
    if (next.page !== undefined) {
      if (next.page > 0) params.set('page', String(next.page));
      else params.delete('page');
    }
    router.push(`/admin?${params.toString()}`);
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    // Nova busca sempre volta para a primeira página.
    pushParams({ q: search, page: 0 });
  }

  return (
    <div className="space-y-4">
      {/* Busca */}
      <form onSubmit={handleSearch} className="flex max-w-md items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome ou e-mail..."
            className="pl-8"
          />
        </div>
        <Button type="submit" variant="outline" size="sm">
          Buscar
        </Button>
      </form>

      {/* Tabela */}
      <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-foreground/10 bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Nome</th>
              <th className="px-4 py-2.5 font-medium">E-mail</th>
              <th className="px-4 py-2.5 font-medium">Plano</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Trial / próx. cobrança</th>
              <th className="px-4 py-2.5 font-medium">Criado em</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  Nenhum usuário encontrado.
                </td>
              </tr>
            ) : (
              rows.map((u) => {
                const planLabel = u.plan ? PLANS[toPlan(u.plan)].label : '—';
                const billingDate =
                  u.status === 'active'
                    ? fmtDate(u.currentPeriodEnd)
                    : u.status === 'trialing'
                      ? fmtDate(u.trialEndsAt)
                      : '—';
                return (
                  <tr
                    key={u.id}
                    className="border-b border-foreground/5 last:border-0 hover:bg-muted/30"
                  >
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{u.name || '—'}</span>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        {u.email}
                        {!u.emailVerified && (
                          <Badge variant="outline" className="text-[10px]">
                            não verificado
                          </Badge>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant="secondary">{planLabel}</Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      {u.status ? (
                        <Badge variant={statusVariant(u.status)}>
                          {STATUS_LABELS[u.status] ?? u.status}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {billingDate}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {fmtDate(u.createdAt)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Paginação por offset */}
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Página {page + 1} · {rows.length}{' '}
          {rows.length === 1 ? 'usuário' : 'usuários'} nesta página
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 0}
            onClick={() => pushParams({ page: page - 1 })}
          >
            <ChevronLeft className="mr-1 size-4" />
            Anterior
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasNext}
            onClick={() => pushParams({ page: page + 1 })}
          >
            Próxima
            <ChevronRight className="ml-1 size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
