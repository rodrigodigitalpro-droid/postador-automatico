// ============================================================
// PAGE HEADER — padrão "Creator Studio": eyebrow lime/iris em tracking
// largo + título na fonte de heading. Usar em todas as páginas do painel
// para coesão (Directive: novas páginas DEVEM usar este componente).
// ============================================================

interface PageHeaderProps {
  /** Eyebrow curto em caps (ex.: "Creator Studio", "Crescimento"). */
  eyebrow: string;
  title: string;
  description?: string;
  /** Slot à direita (botões/ações da página). */
  children?: React.ReactNode;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  children,
}: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">
          {eyebrow}
        </p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </div>
  );
}
