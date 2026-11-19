// W-51 — headers de segurança aplicados a todas as rotas via next.config.ts.
// CSP propositalmente mínima: só diretivas que não interferem em scripts,
// estilos, conexões nem formulários (sem script-src/connect-src/form-action),
// para não quebrar Next (inline do RSC), Sentry e Stripe Checkout (redirect).
// Rotas OG e links públicos continuam funcionando: crawlers buscam a imagem
// por GET direto, sem iframe — frame-ancestors/X-Frame-Options não os afetam.

export type SecurityHeader = { key: string; value: string };

export const CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

export const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'magnetometer=()',
  'gyroscope=()',
  'accelerometer=()',
  'browsing-topics=()',
].join(', ');

export const SECURITY_HEADERS: SecurityHeader[] = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
  { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
];
