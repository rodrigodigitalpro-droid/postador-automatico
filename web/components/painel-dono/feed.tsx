import { AlertTriangle, CircleCheck, CircleX, ListPlus, Radar } from 'lucide-react';
import { formatarDataHoraBrt } from '@/lib/painel-dono/calculos';
import type { EventoFeed, TipoEvento, ValorErros } from '@/lib/painel-dono/consultas';

// ============================================================
// P-0010 — o feed de atividade (A2) e os erros do robô (falhas por rede em
// 7 d + system_alerts). Só leitura: nenhum botão de ação.
// ============================================================

const ICONE: Record<TipoEvento, typeof Radar> = {
  publicou: CircleCheck,
  enfileirou: ListPlus,
  radar: Radar,
  falhou: CircleX,
  alerta: AlertTriangle,
};

const COR: Record<TipoEvento, string> = {
  publicou: 'text-emerald-600',
  enfileirou: 'text-sky-600',
  radar: 'text-iris',
  falhou: 'text-red-600',
  alerta: 'text-amber-600',
};

export function Feed({ eventos }: { eventos: EventoFeed[] }) {
  if (eventos.length === 0) {
    return <p className="text-sm text-muted-foreground">Nada nos últimos 7 dias.</p>;
  }
  return (
    <ol className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
      {eventos.map((e, i) => {
        const Icone = ICONE[e.tipo];
        return (
          <li key={`${e.quando}-${i}`} className="flex items-start gap-2 text-xs">
            <Icone className={`mt-0.5 size-3.5 shrink-0 ${COR[e.tipo]}`} />
            <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{formatarDataHoraBrt(e.quando)}</span>
            <span className="min-w-0">
              {e.link ? (
                <a href={e.link} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                  {e.titulo}
                </a>
              ) : (
                <span className="font-medium">{e.titulo}</span>
              )}
              {e.detalhe && <span className="text-muted-foreground"> · {e.detalhe}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function Erros({ valor }: { valor: ValorErros }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <p className="font-medium">Falhas de envio por rede (7 d): {valor.totalFalhas}</p>
        {valor.falhasPorRede.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhuma falha.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {valor.falhasPorRede.map((r) => (
              <li key={r.rede}>
                <p className="font-semibold">
                  {r.rede}: {r.total}
                </p>
                <ul className="ml-3 list-disc text-muted-foreground">
                  {r.motivos.map((m) => (
                    <li key={m.motivo}>
                      {m.total}× {m.motivo}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-medium">Alertas (7 d): {valor.alertas.length}</p>
        {valor.alertas.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhum alerta.</p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {valor.alertas.map((a, i) => (
              <li key={`${a.quando}-${i}`} className="flex gap-2">
                <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{formatarDataHoraBrt(a.quando)}</span>
                <span>
                  <span className="font-semibold uppercase">{a.severidade}</span> · {a.assunto}{' '}
                  <span className="text-muted-foreground">
                    ({a.origem}
                    {a.global ? ', operacional' : ''})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
