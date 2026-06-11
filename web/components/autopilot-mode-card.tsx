'use client';

import { useState, useTransition } from 'react';
import { Hand, ShieldCheck, Zap, Loader2, Check } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { setAutoPublishMode } from '@/app/(dashboard)/actions';

// ============================================================
// AUTOPILOT MODE CARD (v4.0 Sprint 2)
// Seleção do modo de publicação da conta:
//   manual → tudo espera aprovação humana
//   gate   → IA publica sozinha o que passa na régua de qualidade (recomendado)
//   auto   → publica tudo sem aprovação
// ============================================================

type Mode = 'manual' | 'gate' | 'auto';

const OPTIONS: Array<{
  value: Mode;
  title: string;
  description: string;
  icon: typeof Hand;
  recommended?: boolean;
}> = [
  {
    value: 'manual',
    title: 'Aprovação manual',
    description: 'Todo conteúdo espera o seu OK antes de publicar.',
    icon: Hand,
  },
  {
    value: 'gate',
    title: 'Piloto automático com curadoria',
    description:
      'A IA avalia cada post (nota 0–100). Acima da régua, publica sozinha; abaixo, pede sua revisão.',
    icon: ShieldCheck,
    recommended: true,
  },
  {
    value: 'auto',
    title: 'Piloto automático total',
    description: 'Publica tudo o que gerar, sem aprovação. Confiança máxima.',
    icon: Zap,
  },
];

interface AutopilotModeCardProps {
  socialAccountId: string;
  initialMode: string | null;
}

export function AutopilotModeCard({ socialAccountId, initialMode }: AutopilotModeCardProps) {
  const [mode, setMode] = useState<Mode>(
    (['manual', 'gate', 'auto'].includes(initialMode ?? '') ? initialMode : 'manual') as Mode,
  );
  const [savedFlash, setSavedFlash] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function select(next: Mode) {
    if (next === mode || isPending) return;
    const previous = mode;
    setMode(next); // otimista
    setError(null);
    startTransition(async () => {
      const result = await setAutoPublishMode({ socialAccountId, mode: next });
      if (!result.success) {
        setMode(previous); // rollback
        setError(result.error);
        return;
      }
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    });
  }

  return (
    <Card className="border-brand-muted/50 shadow-[0_0_24px_-14px_var(--brand)]">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-6 items-center justify-center rounded-md bg-gradient-to-br from-brand to-iris">
                <Zap className="size-3.5 text-brand-foreground" strokeWidth={2.5} />
              </span>
              Modo de publicação
            </CardTitle>
            <CardDescription>
              Defina o quanto a IA decide sozinha. Você pode mudar quando quiser.
            </CardDescription>
          </div>
          <div className="text-xs text-muted-foreground min-w-16 text-right" aria-live="polite">
            {isPending ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="size-3 animate-spin" /> Salvando
              </span>
            ) : savedFlash ? (
              <span className="inline-flex items-center gap-1 text-green-600 dark:text-green-400">
                <Check className="size-3" /> Salvo
              </span>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Modo de publicação" className="grid gap-2 md:grid-cols-3">
          {OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={isPending}
                onClick={() => select(opt.value)}
                className={`relative flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition
                  ${active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:border-muted-foreground/40 hover:bg-muted/40'}
                  ${isPending ? 'opacity-70 cursor-wait' : ''}`}
              >
                <span className="flex w-full items-center gap-2">
                  <Icon className={`size-4 shrink-0 ${active ? 'text-primary' : 'text-muted-foreground'}`} />
                  <span className="text-sm font-medium leading-tight">{opt.title}</span>
                  {opt.recommended && (
                    <Badge variant="secondary" className="ml-auto text-[10px] px-1.5 py-0">
                      Recomendado
                    </Badge>
                  )}
                </span>
                <span className="text-xs text-muted-foreground leading-snug">
                  {opt.description}
                </span>
              </button>
            );
          })}
        </div>
        {error && (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
