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
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { reschedulePublication } from '@/app/(dashboard)/calendar/actions';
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
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: publication.id,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.4 : 1,
  };

  const caption = publication.caption?.trim();

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className="flex cursor-grab items-center gap-1.5 rounded-md border bg-background p-1 text-left active:cursor-grabbing"
      role="button"
      aria-label={`Publicação agendada: ${caption ? truncate(caption, 40) : 'sem legenda'}`}
    >
      <div className="flex size-7 flex-shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
        {publication.mediaUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={publication.mediaUrl}
            alt="Preview"
            className="size-full object-cover"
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
  /** Mês inicial visível (ano e índice de mês 0-11, em UTC). */
  initialYear: number;
  initialMonth: number;
}

// ============================================================
// COMPONENTE PRINCIPAL
// ============================================================

export function CalendarView({ publications, initialYear, initialMonth }: CalendarViewProps) {
  const router = useRouter();
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [items, setItems] = useState<Publication[]>(publications);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Sincroniza com nova prop quando o Server Component revalida.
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
    setMonth(m);
    setYear(y);
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;

    const publicationId = String(active.id);
    const targetKey = String(over.id);
    if (targetKey === 'empty') return;

    const pub = items.find((p) => p.id === publicationId);
    if (!pub || !pub.scheduledFor) return;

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
