import { AlertTriangle, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';

// ============================================================
// G7-admin-ops — 2 tabelas SOMENTE LEITURA do painel Admin, 100% via Neon
// (sem API do Trigger). A trava real é o requireAdmin() na ROTA; este
// componente só renderiza dados já autorizados/filtrados pelo servidor.
// Zero PII de pagamento (só usuário/plataforma/estado/motivo/data).
// ============================================================

const FORMAT_LABELS: Record<string, string> = {
  carousel: 'Carrossel',
  reel: 'Reel',
  image: 'Imagem',
  text: 'Texto',
};

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
}

function platformLabel(p: string | null): string {
  if (!p) return '—';
  return PLATFORM_LABEL[p as Platform] ?? p;
}

// ── Seção (a): Tokens com problema ──────────────────────────

export interface TokenIssueRow {
  userName: string;
  userEmail: string;
  platform: string;
  /** ISO ou null (contas desativadas podem ter data no futuro/passado). */
  tokenExpiresAt: string | null;
  isActive: boolean;
  /** true quando tokenExpiresAt já passou (mais urgente). */
  expired: boolean;
}

export function TokenIssuesTable({ rows }: { rows: TokenIssueRow[] }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-4 text-amber-500" />
        <h2 className="font-heading text-lg font-semibold">Tokens com problema</h2>
        <Badge variant="outline" className="text-[10px]">
          {rows.length}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Contas cujo acesso vence em até 7 dias, já venceu, ou foi desativado. Uma
        conta parada interrompe as publicações automáticas do usuário.
      </p>

      <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-foreground/10 bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Usuário</th>
              <th className="px-4 py-2.5 font-medium">Plataforma</th>
              <th className="px-4 py-2.5 font-medium">Vence em</th>
              <th className="px-4 py-2.5 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                  Nenhum token com problema.
                </td>
              </tr>
            ) : (
              rows.map((r, i) => (
                <tr
                  key={`${r.userEmail}-${r.platform}-${i}`}
                  className="border-b border-foreground/5 last:border-0 hover:bg-muted/30"
                >
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{r.userName || '—'}</span>
                    <span className="block text-xs text-muted-foreground">{r.userEmail}</span>
                  </td>
                  <td className="px-4 py-2.5">{platformLabel(r.platform)}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {fmtDateTime(r.tokenExpiresAt)}
                  </td>
                  <td className="px-4 py-2.5">
                    {!r.isActive ? (
                      <Badge variant="destructive">Desativada</Badge>
                    ) : r.expired ? (
                      <Badge variant="destructive">Vencido</Badge>
                    ) : (
                      <Badge variant="secondary">Vence em breve</Badge>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Seção (b): Falhas recentes (7d) ─────────────────────────

export interface RecentFailureRow {
  userName: string;
  userEmail: string;
  format: string;
  /** Rede que falhou (null = falha geral da publicação, sem rede específica). */
  platform: string | null;
  /** Motivo da falha (pode ser null quando o motor não gravou razão). */
  reason: string | null;
  /** ISO da falha (updatedAt da publicação ou createdAt do target). */
  failedAt: string | null;
}

export function RecentFailuresTable({ rows }: { rows: RecentFailureRow[] }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <XCircle className="size-4 text-destructive" />
        <h2 className="font-heading text-lg font-semibold">Falhas recentes (7d)</h2>
        <Badge variant="outline" className="text-[10px]">
          {rows.length}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Publicações que falharam nos últimos 7 dias — inclui falhas por rede
        (publication_targets), onde o motivo específico costuma viver.
      </p>

      <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-foreground/10 bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Usuário</th>
              <th className="px-4 py-2.5 font-medium">Formato</th>
              <th className="px-4 py-2.5 font-medium">Rede</th>
              <th className="px-4 py-2.5 font-medium">Motivo</th>
              <th className="px-4 py-2.5 font-medium">Data</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  Nenhuma falha nos últimos 7 dias.
                </td>
              </tr>
            ) : (
              rows.map((r, i) => (
                <tr
                  key={`${r.userEmail}-${r.platform ?? 'all'}-${i}`}
                  className="border-b border-foreground/5 last:border-0 hover:bg-muted/30"
                >
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{r.userName || '—'}</span>
                    <span className="block text-xs text-muted-foreground">{r.userEmail}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge variant="secondary">
                      {FORMAT_LABELS[r.format] ?? r.format}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {r.platform ? platformLabel(r.platform) : 'Geral'}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    <span className="line-clamp-2 max-w-md">{r.reason || '—'}</span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {fmtDateTime(r.failedAt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
