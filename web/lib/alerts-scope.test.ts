import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// W-45 — admin.ts é server-only e importa a sessão; aqui só interessa a
// função pura isAdminEmail, então os módulos de runtime do Next viram stubs.
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/auth', () => ({ auth: {} }));

import { canSeeOperationalAlerts, redactAlertError } from './alerts-scope';

describe('W-45 — canSeeOperationalAlerts', () => {
  const original = process.env.ADMIN_EMAILS;
  beforeEach(() => {
    process.env.ADMIN_EMAILS = 'dono@exemplo.com, Ops@Exemplo.com';
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = original;
  });

  it('admin da allowlist vê os operacionais (case-insensitive)', () => {
    expect(canSeeOperationalAlerts('dono@exemplo.com')).toBe(true);
    expect(canSeeOperationalAlerts('  OPS@exemplo.com ')).toBe(true);
  });

  it('cliente comum não vê', () => {
    expect(canSeeOperationalAlerts('cliente@outra.com')).toBe(false);
  });

  it('sem e-mail ou sem ADMIN_EMAILS é fail-closed', () => {
    expect(canSeeOperationalAlerts(null)).toBe(false);
    expect(canSeeOperationalAlerts(undefined)).toBe(false);
    expect(canSeeOperationalAlerts('')).toBe(false);
    delete process.env.ADMIN_EMAILS;
    expect(canSeeOperationalAlerts('dono@exemplo.com')).toBe(false);
  });
});

describe('W-45 — redactAlertError', () => {
  const alert = { id: 'a1', subject: 'Falha', error: 'Resend 403: domínio não verificado' };

  it('não-admin recebe error null, resto intacto', () => {
    const out = redactAlertError(alert, false);
    expect(out.error).toBeNull();
    expect(out.subject).toBe('Falha');
    expect(alert.error).not.toBeNull(); // não muta o original
  });

  it('admin mantém o error', () => {
    expect(redactAlertError(alert, true).error).toBe(alert.error);
  });
});
