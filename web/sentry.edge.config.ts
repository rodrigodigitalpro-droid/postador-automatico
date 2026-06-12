import * as Sentry from '@sentry/nextjs';

// Runtime Edge (middleware). Carregado via instrumentation.ts quando
// NEXT_RUNTIME=edge. Sem DSN, init() não roda: zero efeito.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
  });
}
