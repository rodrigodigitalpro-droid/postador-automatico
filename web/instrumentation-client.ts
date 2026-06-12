import * as Sentry from '@sentry/nextjs';

// SDK no browser. NEXT_PUBLIC_ é necessário para o valor entrar no bundle
// client (DSN não é segredo — é um endpoint público de ingestão).
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    // Erros de dev local não vão para o painel de produção.
    enabled: process.env.NODE_ENV === 'production',
  });
}

// Instrumenta navegações do App Router como transações.
// Sem DSN o SDK nunca inicializa e a função é no-op.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
