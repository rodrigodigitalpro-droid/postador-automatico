'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

// W-57 — error boundary do painel: um erro de renderização numa rota do
// dashboard fica contido aqui (sidebar/nav continuam de pé) em vez de subir
// até o global-error, que troca a página inteira. Mesmo padrão de captura do
// global-error.tsx — sem DSN, captureException é no-op.
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center" role="alert">
      <h1 className="text-xl font-semibold">Algo deu errado</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Um erro inesperado interrompeu esta página. Ele foi registrado — tente
        novamente em instantes.
      </p>
      <Button className="mt-6" onClick={() => reset()}>
        Tentar novamente
      </Button>
    </div>
  );
}
