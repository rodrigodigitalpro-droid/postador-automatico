import type { NextConfig } from 'next';
import path from 'path';
import { withSentryConfig } from '@sentry/nextjs';

const nextConfig: NextConfig = {
  // Silenciar warning de múltiplos lockfiles (subprojeto independente em monorepo)
  outputFileTracingRoot: path.join(__dirname, '../'),
};

// Observabilidade central (I-03). O wrapper é obrigatório mesmo sem upload de
// source maps — é ele que injeta a instrumentação automática nas rotas e no
// middleware. sourcemaps.disable + silent: o build nunca exige auth token.
// Em runtime, sem NEXT_PUBLIC_SENTRY_DSN o SDK não inicializa: zero efeito.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG ?? 'postador',
  project: process.env.SENTRY_PROJECT ?? 'postador-web',
  sourcemaps: { disable: true },
  silent: true,
});
