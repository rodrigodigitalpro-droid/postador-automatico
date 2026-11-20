import { describe, expect, it } from 'vitest';

import { AUTH_RATE_LIMIT_RULES, authRateLimit } from './auth-rate-limit';

describe('W-63 — rate limit do Better Auth', () => {
  it('persiste em banco e fica sempre ligado', () => {
    expect(authRateLimit.enabled).toBe(true);
    expect(authRateLimit.storage).toBe('database');
    expect(authRateLimit.customRules).toBe(AUTH_RATE_LIMIT_RULES);
  });

  it('cobre login, cadastro, redefinição de senha e reenvio de verificação', () => {
    for (const path of [
      '/sign-in/*',
      '/sign-up/*',
      '/request-password-reset',
      '/forget-password',
      '/reset-password',
      '/send-verification-email',
    ] as const) {
      expect(AUTH_RATE_LIMIT_RULES[path], path).toMatchObject({
        window: expect.any(Number),
        max: expect.any(Number),
      });
    }
  });

  it('regras são mais estritas que os padrões do Better Auth (requisições por segundo)', () => {
    // Padrões 1.6.x: sign-in/sign-up 3 em 10 s; reset/verificação 3 em 60 s.
    const taxa = (r: { window: number; max: number }) => r.max / r.window;
    expect(taxa(AUTH_RATE_LIMIT_RULES['/sign-in/*'])).toBeLessThan(3 / 10);
    expect(taxa(AUTH_RATE_LIMIT_RULES['/sign-up/*'])).toBeLessThan(3 / 10);
    expect(taxa(AUTH_RATE_LIMIT_RULES['/request-password-reset'])).toBeLessThan(3 / 60);
    expect(taxa(AUTH_RATE_LIMIT_RULES['/reset-password'])).toBeLessThan(3 / 60);
    expect(taxa(AUTH_RATE_LIMIT_RULES['/send-verification-email'])).toBeLessThan(3 / 60);
  });

  it('/get-session fica fora (evita escrita no banco a cada navegação)', () => {
    expect(AUTH_RATE_LIMIT_RULES['/get-session']).toBe(false);
  });
});
