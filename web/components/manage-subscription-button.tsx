'use client';

import { useState, useTransition } from 'react';
import { Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createBillingPortalSession } from '@/app/(dashboard)/billing/actions';

// ============================================================
// ManageSubscriptionButton (BILL-04) — abre o Stripe Customer Portal
// (trocar plano / atualizar cartão / cancelar). Só aparece quando o
// usuário já tem um customer no Stripe (assinou ao menos uma vez).
// ============================================================

export function ManageSubscriptionButton() {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleClick() {
    setError(null);
    startTransition(async () => {
      // Em sucesso a action faz redirect() ao portal e não retorna.
      const result = await createBillingPortalSession();
      if (result && !result.success) {
        setError(result.error);
      }
    });
  }

  return (
    <div className="space-y-2">
      <Button variant="outline" onClick={handleClick} disabled={isPending}>
        <Settings2 className="size-4" />
        {isPending ? 'Abrindo…' : 'Gerenciar assinatura'}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
