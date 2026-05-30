'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { createCheckoutSession } from '@/app/(dashboard)/billing/actions';
import type { Plan } from '@/lib/plans';

interface SubscribeButtonProps {
  plan: Exclude<Plan, 'trial'>;
  label: string;
  /** True quando este é o plano ativo do usuário (desabilita o botão). */
  current: boolean;
}

export function SubscribeButton({ plan, label, current }: SubscribeButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleClick() {
    setError(null);
    startTransition(async () => {
      // Em sucesso a action faz redirect() ao Stripe e não retorna.
      const result = await createCheckoutSession({ plan });
      if (result && !result.success) {
        setError(result.error);
      }
    });
  }

  if (current) {
    return (
      <Button variant="outline" disabled className="w-full">
        Plano atual
      </Button>
    );
  }

  return (
    <div className="w-full space-y-2">
      <Button onClick={handleClick} disabled={isPending} className="w-full">
        {isPending ? 'Redirecionando…' : label}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
