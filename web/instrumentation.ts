import * as Sentry from '@sentry/nextjs';

// Observabilidade central (I-03). instrumentation.ts é estável no Next.js 15
// (sem flag experimental). O check de NEXT_RUNTIME garante que cada runtime
// carregue apenas o config compatível (o edge não tem APIs Node.js).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

// Captura erros de Server Components, middleware e route handlers.
// Sem DSN o SDK nunca inicializa e captureRequestError é no-op.
export const onRequestError = Sentry.captureRequestError;
