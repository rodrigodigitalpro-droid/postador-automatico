'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { ChevronLeft, ChevronRight, ImageOff, Film } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { reschedulePublication } from '@/app/(dashboard)/calendar/actions';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import type { Publication } from '@/db/schema';

// ============================================================
// HELPERS DE DATA (tudo em UTC para casar com o backend)
// ============================================================

const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_LABELS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** Chave YYYY-MM-DD (UTC) usada para agrupar publicações por dia. */
function dayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

function asDate(value: Date | string): Date {
  return typeof value === 'string' ? new Date(value) : value;
}

// G4-card-info — a grade agrupa por dia UTC (dayKey), então o horário do card
// TAMBÉM é exibido em UTC e rotulado 'UTC' — misturar UTC no agrupamento com
// horário local na exibição botaria o post num dia e mostraria a hora de outro.
function timeLabelUTC(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

// G4-card-info — selo curto do formato editorial da publicação.
const FORMAT_BADGE: Record<string, string> = {
  carousel: 'Carrossel',
  reel: 'Reel',
  image: 'Imagem',
  text: 'Texto',
};

// G4-card-info — redes-alvo da publicação vêm de publications.targetPlatforms
// (JSON no SELECT da page; null = ['instagram']). NÃO usar publication_targets:
// aquela tabela só ganha linhas DEPOIS de publicar, então ficaria vazia para
// posts agendados (justamente os que aparecem no calendário).
function parseTargetPlatforms(raw: string | null | undefined): string[] {
  if (!raw) return ['instagram'];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const list = parsed.filter((p): p is string => typeof p === 'string');
      return list.length > 0 ? list : ['instagram'];
    }
  } catch {
    /* fallback abaixo */
  }
  return ['instagram'];
}

// G2-guarda-drag — só posts nestes estados podem ser arrastados/reagendados.
// Espelha a regra do servidor (reschedulePublication) para o guard client-side
// ser coerente; a trava real continua no server action.
const RESCHEDULABLE_STATUSES = new Set(['pending', 'approved']);

// G2-guarda-drag — selo curto do estado terminal (por que não dá pra arrastar).
const STATUS_BADGE: Record<string, string> = {
  published: 'Publicado',
  failed: 'Falhou',
  publishing: 'Publicando',
};

/**
 * Gera a grade do mês: lista de semanas, cada uma com 7 células.
 * Células fora do mês visível são `null`.
 */
function buildMonthGrid(year: number, month: number): (Date | null)[][] {
  const firstDay = new Date(Date.UTC(year, month, 1));
  const startWeekday = firstDay.getUTCDay(); // 0 = domingo
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  const cells: (Date | null)[] = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(Date.UTC(year, month, d)));
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

// ============================================================
// CARD ARRASTÁVEL (publicação)
// ============================================================

function DraggablePublication({ publication }: { publication: Publication }) {
  // G2-guarda-drag — post publicado/falhado/publicando/regenerando NÃO é
  // arrastável (histórico ou em trânsito). useDraggable com disabled desliga o
  // gesto; o card fica visível como registro (não filtramos da query).
  const isReschedulable = RESCHEDULABLE_STATUSES.has(publication.status);

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: publication.id,
    disabled: !isReschedulable,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.4 : 1,
  };

  const caption = publication.caption?.trim();
  const isReel = publication.format === 'reel';
  const formatLabel = FORMAT_BADGE[publication.format] ?? publication.format;
  const statusBadge = STATUS_BADGE[publication.status];
  const platforms = parseTargetPlatforms(publication.targetPlatforms);
  const scheduled = publication.scheduledFor ? asDate(publication.scheduledFor) : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(isReschedulable ? listeners : {})}
      {...attributes}
      className={[
        'flex flex-col gap-1 rounded-md border bg-background p-1 text-left',
        isReschedulable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
      ].join(' ')}
      role="button"
      aria-label={`Publicação agendada (${formatLabel})${statusBadge ? ` — ${statusBadge}` : ''}: ${caption ? truncate(caption, 40) : 'sem legenda'}`}
    >
      <div className="flex items-center gap-1.5">
        <div className="flex size-7 flex-shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
          {/* G3-thumb-reel — ramifica por format === 'reel' (NUNCA por extensão):
              o reel usa coverUrl como <img> (a capa 1080x1920); sem capa, mostra
              o ícone Film. NUNCA aponta <img> pro .mp4 (quebra) nem usa <video>
              (o box tem só 28px — desperdício e sem thumbnail garantida). */}
          {isReel ? (
            publication.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={publication.coverUrl}
                alt="Capa do reel"
                className="size-full object-cover"
                loading="lazy"
                decoding="async"
                draggable={false}
              />
            ) : (
              <Film className="size-3.5 text-muted-foreground" />
            )
          ) : publication.mediaUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={publication.mediaUrl}
              alt="Preview"
              className="size-full object-cover"
              loading="lazy"
              decoding="async"
              draggable={false}
            />
          ) : (
            <ImageOff className="size-3.5 text-muted-foreground" />
          )}
        </div>
        <span className="min-w-0 flex-1 truncate text-[11px] leading-tight">
          {caption ? truncate(caption, 24) : <span className="italic text-muted-foreground">Sem legenda</span>}
        </span>
      </div>
      {/* G4-card-info — linha de metadados: formato + horário (UTC) + mini-ícones
          de rede. G2 — selo do estado terminal quando não é reagendável. */}
      <div className="flex flex-wrap items-center gap-1 pl-0.5">
        <span className="rounded bg-muted px-1 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
          {formatLabel}
        </span>
        {scheduled && (
          <span className="text-[9px] tabular-nums text-muted-foreground">
            {timeLabelUTC(scheduled)}
          </span>
        )}
        {platforms.map((p) => (
          <span
            key={p}
            className="inline-flex size-3.5 items-center justify-center rounded-full bg-iris/15 text-[8px] font-bold uppercase text-iris"
            title={PLATFORM_LABEL[p as Platform] ?? p}
            aria-label={PLATFORM_LABEL[p as Platform] ?? p}
          >
            {p.charAt(0).toUpperCase()}
          </span>
        ))}
        {statusBadge && (
          <span className="rounded bg-foreground/10 px-1 text-[9px] font-medium text-muted-foreground">
            {statusBadge}
          </span>
        )}
      </div>
    </div>
  );
}

// ============================================================
// CÉLULA DE DIA (drop target)
// ============================================================

function DayCell({
  date,
  publications,
  isToday,
}: {
  date: Date | null;
  publications: Publication[];
  isToday: boolean;
}) {
  const key = date ? dayKey(date) : 'empty';
  const { setNodeRef, isOver } = useDroppable({ id: key, disabled: !date });

  if (!date) {
    return <div className="min-h-[96px] rounded-md bg-muted/20" aria-hidden />;
  }

  return (
    <div
      ref={setNodeRef}
      className={[
        'flex min-h-[96px] flex-col gap-1 rounded-md border p-1.5 transition-colors',
        isOver ? 'border-primary bg-primary/5' : 'bg-card',
      ].join(' ')}
    >
      <span
        className={[
          'text-xs font-medium',
          isToday ? 'flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground' : 'text-muted-foreground',
        ].join(' ')}
      >
        {date.getUTCDate()}
      </span>
      <div className="flex flex-col gap-1">
        {publications.map((pub) => (
          <DraggablePublication key={pub.id} publication={pub} />
        ))}
      </div>
    </div>
  );
}

// ============================================================
// PROPS
// ============================================================

interface CalendarViewProps {
  publications: Publication[];
  /** Mês visível (ano e índice de mês 0-11, em UTC) — DERIVADO da URL na page. */
  year: number;
  month: number;
}

// ============================================================
// COMPONENTE PRINCIPAL
// ============================================================

export function CalendarView({ publications, year, month }: CalendarViewProps) {
  const router = useRouter();
  // G1-mes-server — year/month NÃO têm mais state local: vêm das props
  // (derivadas da URL na page). Navegar de mês é um router.push que re-executa
  // o Server Component e re-busca as publicações do mês certo.
  const [items, setItems] = useState<Publication[]>(publications);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Sincroniza com nova prop quando o Server Component revalida (drag-reschedule
  // + router.refresh()) OU quando o mês muda pela URL (novo SELECT).
  React.useEffect(() => {
    setItems(publications);
  }, [publications]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const weeks = useMemo(() => buildMonthGrid(year, month), [year, month]);

  // Agrupa publicações agendadas por dia (chave UTC).
  const byDay = useMemo(() => {
    const map = new Map<string, Publication[]>();
    for (const pub of items) {
      if (!pub.scheduledFor) continue;
      const k = dayKey(asDate(pub.scheduledFor));
      const list = map.get(k) ?? [];
      list.push(pub);
      map.set(k, list);
    }
    return map;
  }, [items]);

  const todayKey = dayKey(new Date());

  // G1-mes-server — navega mudando a URL (?y=YYYY&m=MM, m humano 1-12). O
  // scroll: false evita pular pro topo. A page relê searchParams e re-busca.
  function goToMonth(delta: number) {
    let m = month + delta;
    let y = year;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    router.push(`/calendar?y=${y}&m=${String(m + 1).padStart(2, '0')}`, {
      scroll: false,
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;

    const publicationId = String(active.id);
    const targetKey = String(over.id);
    if (targetKey === 'empty') return;

    const pub = items.find((p) => p.id === publicationId);
    if (!pub || !pub.scheduledFor) return;

    // G2-guarda-drag — defesa client-side: só reagenda pending/approved. O
    // useDraggable já desativa o gesto, mas manter o guard aqui evita reagendar
    // por evento residual (a trava autoritativa continua no server action).
    if (!RESCHEDULABLE_STATUSES.has(pub.status)) return;

    // Não faz nada se soltar no mesmo dia.
    if (dayKey(asDate(pub.scheduledFor)) === targetKey) return;

    const [ty, tm, td] = targetKey.split('-').map(Number);
    if (!ty || !tm || !td) return;
    const original = asDate(pub.scheduledFor);
    const newDate = new Date(
      Date.UTC(ty, tm - 1, td, original.getUTCHours(), original.getUTCMinutes(), original.getUTCSeconds()),
    );

    // Atualização otimista.
    const previous = items;
    setItems((prev) =>
      prev.map((p) => (p.id === publicationId ? { ...p, scheduledFor: newDate } : p)),
    );
    setError(null);

    startTransition(async () => {
      const result = await reschedulePublication({
        publicationId,
        newDate: newDate.toISOString(),
      });
      if (!result.success) {
        setItems(previous); // rollback
        setError(result.error);
      } else {
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Navegação de mês */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {MONTH_LABELS[month]} {year}
        </h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => goToMonth(-1)} aria-label="Mês anterior">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => goToMonth(1)} aria-label="Próximo mês">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        {/* Cabeçalho dos dias da semana */}
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="py-1 text-center text-xs font-medium text-muted-foreground">
              {label}
            </div>
          ))}
        </div>

        {/* Grade do mês */}
        <div className="flex flex-col gap-1.5">
          {weeks.map((week, wi) => (
            <div key={wi} className="grid grid-cols-7 gap-1.5">
              {week.map((date, di) => {
                const k = date ? dayKey(date) : `empty-${wi}-${di}`;
                return (
                  <DayCell
                    key={k}
                    date={date}
                    publications={date ? byDay.get(dayKey(date)) ?? [] : []}
                    isToday={!!date && dayKey(date) === todayKey}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </DndContext>
    </div>
  );
}
