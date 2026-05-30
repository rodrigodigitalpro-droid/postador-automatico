'use client';

import React, { useState, useTransition } from 'react';
import { Info, Loader2 } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from '@/components/ui/tooltip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { updateScheduleMode } from '@/app/(dashboard)/calendar/actions';

// ============================================================
// MODOS DE AGENDAMENTO
// ============================================================

type ScheduleMode = 'manual' | 'ia-sem-dados' | 'ia-com-dados';

const MODE_OPTIONS: { value: ScheduleMode; label: string; description: string }[] = [
  {
    value: 'manual',
    label: 'Manual',
    description: 'Horários fixos definidos por você.',
  },
  {
    value: 'ia-sem-dados',
    label: 'IA (sem dados)',
    description: 'A IA (Gemini) sugere os melhores horários para você.',
  },
  {
    value: 'ia-com-dados',
    label: 'IA (com dados)',
    description: 'A IA usa Meta Insights + Gemini para otimizar os horários.',
  },
];

function isScheduleMode(value: string): value is ScheduleMode {
  return value === 'manual' || value === 'ia-sem-dados' || value === 'ia-com-dados';
}

// ============================================================
// PROPS
// ============================================================

interface ScheduleModeSelectorProps {
  socialAccountId: string;
  accountLabel: string;
  currentMode: ScheduleMode;
}

// ============================================================
// COMPONENTE
// ============================================================

export function ScheduleModeSelector({
  socialAccountId,
  accountLabel,
  currentMode,
}: ScheduleModeSelectorProps) {
  const [mode, setMode] = useState<ScheduleMode>(currentMode);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleChange(value: string | null) {
    if (!value || !isScheduleMode(value) || value === mode) return;

    const previous = mode;
    setMode(value);
    setError(null);

    startTransition(async () => {
      const result = await updateScheduleMode({ socialAccountId, modo: value });
      if (!result.success) {
        setMode(previous);
        setError(result.error);
      }
    });
  }

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-2 rounded-lg border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="truncate text-sm font-medium">{accountLabel}</span>
            <Tooltip>
              <TooltipTrigger>
                <Info className="size-3.5 text-muted-foreground" aria-label="Sobre os modos de agendamento" />
              </TooltipTrigger>
              <TooltipContent>
                Escolha como os horários de publicação desta conta são definidos.
              </TooltipContent>
            </Tooltip>
          </div>
          {isPending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        </div>

        <Select value={mode} onValueChange={handleChange}>
          <SelectTrigger className="w-full" aria-label="Modo de agendamento">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                <Tooltip>
                  <TooltipTrigger>
                    <span className="flex items-center gap-1.5">
                      {opt.label}
                      <Info className="size-3 text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{opt.description}</TooltipContent>
                </Tooltip>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <p className="text-xs text-muted-foreground">
          {MODE_OPTIONS.find((o) => o.value === mode)?.description}
        </p>

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </TooltipProvider>
  );
}
