'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Coins, Loader2 } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { updateCreditBudget } from '@/app/(dashboard)/actions';

// M-53 — indicador de créditos restantes no mês + ajuste do teto mensal
// (monthlyCreditBudget) da conta. D6 (M-108): os créditos são da conta Google
// Flow do PRÓPRIO usuário (não jargão interno "Omni Flash") — usados para
// dimensionar os roteiros de avatar 9:16.
interface CreditBudgetCardProps {
  socialAccountId: string;
  monthlyBudget: number;
  spent: number;
  remaining: number;
  /** Total de roteiros GERADOS no mês (usados ou não). */
  generatedThisMonth: number;
  /** Roteiros MARCADOS COMO USADOS no mês (só esses descontam o orçamento). */
  usedThisMonth: number;
  videosPerMonth: number;
}

export function CreditBudgetCard({
  socialAccountId,
  monthlyBudget,
  spent,
  remaining,
  generatedThisMonth,
  usedThisMonth,
  videosPerMonth,
}: CreditBudgetCardProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [budget, setBudget] = useState(String(monthlyBudget));

  const usedPct = monthlyBudget > 0 ? Math.min(100, Math.round((spent / monthlyBudget) * 100)) : 0;

  function handleSave() {
    const value = Number(budget);
    if (!Number.isFinite(value) || value < 60) {
      toast.error('Informe um teto mensal de pelo menos 60 créditos.');
      return;
    }
    startTransition(async () => {
      const result = await updateCreditBudget({
        socialAccountId,
        monthlyCreditBudget: value,
      });
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success('Orçamento de créditos atualizado.');
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Coins className="size-4 text-iris" />
          Créditos do seu Google Flow
        </CardTitle>
        <CardDescription>
          São os créditos da sua própria conta do Google Flow, usados para gerar os roteiros
          de avatar. O Roteirista dimensiona a duração e o número de cenas pelos créditos
          restantes — contando só roteiros marcados como usados.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-bold text-foreground">
              {remaining.toLocaleString('pt-BR')}
            </span>
            <span className="text-sm text-muted-foreground">
              de {monthlyBudget.toLocaleString('pt-BR')} créditos restantes
            </span>
          </div>
          <Progress value={usedPct} />
          <p className="text-xs text-muted-foreground">
            {spent.toLocaleString('pt-BR')} créditos descontados de {usedThisMonth}{' '}
            {usedThisMonth === 1 ? 'roteiro usado' : 'roteiros usados'} ·{' '}
            {generatedThisMonth} {generatedThisMonth === 1 ? 'gerado' : 'gerados'} este mês ·
            meta de {videosPerMonth} vídeos/mês
          </p>
          <p className="text-[11px] text-muted-foreground">
            Só roteiros marcados como <strong>usados</strong> descontam o orçamento.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3 border-t border-foreground/10 pt-4">
          <div className="space-y-1.5">
            <Label htmlFor="monthly-budget">Teto mensal de créditos</Label>
            <Input
              id="monthly-budget"
              type="number"
              min={60}
              step={50}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="w-32"
            />
          </div>
          <Button variant="outline" onClick={handleSave} disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin mr-1" /> : null}
            Salvar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
