import { cn } from '@/lib/utils';
import { SeloEstado } from '@/components/painel-dono/bloco';
import { formatarNumero, type Estado } from '@/lib/painel-dono/calculos';

// ============================================================
// P-0010 — a barra mínimo / alvo / excelente de uma meta (D7). A escala vai
// de 0 ao "excelente"; o mínimo e o alvo são marcas na barra. Sem valor atual
// = barra vazia em cinza com o motivo.
// ============================================================

export function BarraMeta({
  titulo,
  estado,
  rotuloEstado,
  atual,
  minimo,
  alvo,
  excelente,
  textos,
  detalhe,
}: {
  titulo: string;
  estado: Estado;
  rotuloEstado?: string;
  atual: number | null;
  minimo?: number;
  alvo?: number;
  excelente?: number;
  textos: { minimo: string; alvo: string; excelente: string };
  detalhe?: React.ReactNode;
}) {
  const escala = excelente && excelente > 0 ? excelente : null;
  const pct = (v: number | undefined | null) =>
    escala && v != null ? `${Math.min(100, Math.max(0, (v / escala) * 100))}%` : null;
  const largura = pct(atual);
  return (
    <div className="space-y-2" data-meta={titulo}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{titulo}</p>
        <SeloEstado estado={estado} rotulo={rotuloEstado} />
      </div>
      <div className="relative h-3 overflow-hidden rounded-full bg-muted ring-1 ring-foreground/10">
        {largura && (
          <div
            className={cn('h-full rounded-full', estado === 'com_dado' ? 'bg-emerald-500' : 'bg-amber-500')}
            style={{ width: largura }}
          />
        )}
        {pct(minimo) && <span className="absolute top-0 h-full w-px bg-foreground/40" style={{ left: pct(minimo)! }} />}
        {pct(alvo) && <span className="absolute top-0 h-full w-0.5 bg-foreground/70" style={{ left: pct(alvo)! }} />}
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 text-[11px] text-muted-foreground">
        <span>mínimo: {textos.minimo}</span>
        <span className="font-semibold text-foreground">alvo: {textos.alvo}</span>
        <span>excelente: {textos.excelente}</span>
      </div>
      <p className="text-sm">
        Atual:{' '}
        <span className={cn('font-semibold', atual == null && 'text-muted-foreground')}>
          {atual == null ? 'sem dado' : formatarNumero(atual)}
        </span>
      </p>
      {detalhe && <div className="text-xs text-muted-foreground">{detalhe}</div>}
    </div>
  );
}
