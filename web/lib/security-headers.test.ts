import { describe, expect, it } from 'vitest';
import {
  CONTENT_SECURITY_POLICY,
  PERMISSIONS_POLICY,
  SECURITY_HEADERS,
} from './security-headers';
import nextConfig from '../next.config';

// W-51 — trava de regressão dos headers de segurança.
describe('W-51 — headers de segurança', () => {
  const byKey = Object.fromEntries(SECURITY_HEADERS.map((h) => [h.key, h.value]));

  it('define os headers básicos', () => {
    expect(byKey['X-Frame-Options']).toBe('DENY');
    expect(byKey['X-Content-Type-Options']).toBe('nosniff');
    expect(byKey['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
  });

  it('Permissions-Policy desliga câmera, microfone e geolocalização', () => {
    for (const feature of ['camera=()', 'microphone=()', 'geolocation=()']) {
      expect(PERMISSIONS_POLICY).toContain(feature);
    }
  });

  it('CSP é mínima: sem diretivas que quebram Next/Sentry/Stripe', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("base-uri 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    for (const forbidden of ['script-src', 'default-src', 'connect-src', 'form-action', 'style-src']) {
      expect(CONTENT_SECURITY_POLICY).not.toContain(forbidden);
    }
  });

  it('next.config aplica os headers a todas as rotas', async () => {
    expect(typeof nextConfig.headers).toBe('function');
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === '/(.*)');
    expect(all?.headers).toEqual(SECURITY_HEADERS);
  });
});
