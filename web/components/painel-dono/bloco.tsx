import { cn } from '@/lib/utils';
import { ROTULO_ESTADO, formatarDataHoraBrt, type Estado } from '@/lib/painel-dono/calculos';

// ============================================================
// P-0010 — o cartão de um bloco do painel do dono: código, título, selo de
// estado, fonte e data da última coleta. "Sem dado" e "não se calcula" ficam
// em cinza e mostram só o porquê, nunca um número.
// ============================================================

const COR_ESTADO: Record<Estado, string> = {
  com_dado: 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300',
  parcial: 'bg-amber-500/15 text-amber-800 ring-amber-500/30 dark:text-amber-300',
  zero: 'bg-sky-500/15 text-sky-800 ring-sky-500/30 dark:text-sky-300',
  sem_dado: 'bg-muted text-muted-foreground ring-foreground/10',
  nao_se_calcula: 'bg-muted text-muted-foreground ring-foreground/10',
};

export interface MetaBloco {
  estado: Estado;
  fonte: string;
  coletadoEm: string | null;
  motivo: string | null;
  rotuloEstado?: string;
}

export function SeloEstado({ estado, rotulo }: { estado: Estado; rotulo?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1',
        COR_ESTADO[estado],
      )}
    >
      {rotulo ?? ROTULO_ESTADO[estado]}
    </span>
  );
}

export function Bloco({
  codigo,
  titulo,
  meta,
  children,
  className,
}: {
  codigo: string;
  titulo: string;
  meta: MetaBloco;
  children?: React.ReactNode;
  className?: string;
}) {
  const apagado = meta.estado === 'sem_dado' || meta.estado === 'nao_se_calcula';
  return (
    <section
      data-bloco={codigo}
      data-estado={meta.estado}
      className={cn(
        'flex flex-col gap-3 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10',
        apagado && 'bg-muted/40',
        className,
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{codigo}</p>
          <h3 className="font-heading text-base font-semibold leading-snug">{titulo}</h3>
        </div>
        <SeloEstado estado={meta.estado} rotulo={meta.rotuloEstado} />
      </header>

      {apagado ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold">{ROTULO_ESTADO[meta.estado]}</span>
          {meta.motivo ? `: ${meta.motivo}` : ''}
        </p>
      ) : (
        <div className="space-y-2">{children}</div>
      )}
      {apagado && children}

      <footer className="mt-auto flex flex-wrap gap-x-3 gap-y-1 border-t border-foreground/5 pt-2 text-[11px] text-muted-foreground">
        <span>Fonte: {meta.fonte}</span>
        <span className={meta.coletadoEm ? undefined : 'text-muted-foreground/60'}>
          {meta.coletadoEm ? `Coleta: ${formatarDataHoraBrt(meta.coletadoEm)}` : 'sem coleta'}
        </span>
        {!apagado && meta.motivo && <span className="basis-full">{meta.motivo}</span>}
      </footer>
    </section>
  );
}

/** Número grande + legenda curta. `valor` null = "sem dado" em cinza. */
export function Numero({ valor, legenda }: { valor: string | null; legenda?: string }) {
  return (
    <div>
      <p className={cn('font-heading text-2xl font-bold', valor == null && 'text-muted-foreground')}>
        {valor ?? 'sem dado'}
      </p>
      {legenda && <p className="text-xs text-muted-foreground">{legenda}</p>}
    </div>
  );
}
