import type { NextConfig } from 'next';
import path from 'path';
import { withSentryConfig } from '@sentry/nextjs';
import { SECURITY_HEADERS } from './lib/security-headers';

const nextConfig: NextConfig = {
  // Silenciar warning de múltiplos lockfiles (subprojeto independente em monorepo)
  outputFileTracingRoot: path.join(__dirname, '../'),
  // W-66 — lint roda no CI (npm run lint), não no build da Vercel: um warning
  // novo nunca deve derrubar deploy.
  eslint: { ignoreDuringBuilds: true },
  // W-51 — headers de segurança em todas as rotas (ver lib/security-headers.ts).
  async headers() {
    return [{ source: '/(.*)', headers: SECURITY_HEADERS }];
  },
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
