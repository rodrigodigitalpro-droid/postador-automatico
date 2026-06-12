'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

// Error boundary raiz do App Router — substitui o layout INTEIRO quando um
// erro de renderização escapa dos error boundaries aninhados, por isso traz
// os próprios <html>/<body> e estilos inline (globals.css não carrega aqui).
// Erros de Server Components são capturados por onRequestError (instrumentation.ts);
// este arquivo cobre o lado client. Sem DSN, captureException é no-op.
export default function GlobalError({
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
    <html lang="pt-BR">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, sans-serif',
          background: '#faf9f3',
          color: '#1f2421',
        }}
      >
        <div style={{ textAlign: 'center', padding: 24, maxWidth: 420 }}>
          <h1 style={{ fontSize: 22, marginBottom: 8 }}>Algo deu errado</h1>
          <p style={{ color: '#5f6660', fontSize: 14, lineHeight: 1.5, marginBottom: 20 }}>
            Um erro inesperado interrompeu a página. Ele foi registrado — tente
            novamente em instantes.
          </p>
          <button
            onClick={() => reset()}
            style={{
              padding: '10px 22px',
              borderRadius: 10,
              border: 'none',
              background: '#1f2421',
              color: '#f4f3ec',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Tentar novamente
          </button>
        </div>
      </body>
    </html>
  );
}
