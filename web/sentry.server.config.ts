import * as Sentry from '@sentry/nextjs';

// Runtime Node.js (SSR, API routes, Server Actions). Carregado via
// instrumentation.ts quando NEXT_RUNTIME=nodejs.
// Sem NEXT_PUBLIC_SENTRY_DSN definido, init() não roda: zero efeito.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
  });
}
