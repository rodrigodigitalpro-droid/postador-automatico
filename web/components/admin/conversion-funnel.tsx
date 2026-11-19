import { Filter } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { formatRate, type FunnelStep } from '@/lib/funnel';

// ============================================================
// W-58 — Card do funil de conversão no /admin (somente leitura).
// Os dados chegam já agregados e autorizados pela rota (requireAdmin);
// aqui só renderiza contagens e taxas — nenhum dado individual de usuário.
// ============================================================

export function ConversionFunnel({ steps }: { steps: FunnelStep[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Filter className="size-4 text-muted-foreground" />
          Funil de conversão
        </CardTitle>
        <CardDescription>
          Cumulativo: cada etapa conta só quem também passou pelas anteriores.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={s.key} className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                <span className="font-medium">
                  {i + 1}. {s.label}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  <span className="font-heading text-base font-bold text-foreground">
                    {s.count}
                  </span>
                  {i > 0 && (
                    <>
                      {' · '}
                      {formatRate(s.fromPrevious)} da etapa anterior
                      {' · '}
                      {formatRate(s.fromTop)} do total
                    </>
                  )}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.round((s.fromTop ?? 0) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
