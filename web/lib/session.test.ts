import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// W-59 — sessão e assinatura deduplicadas por request.
//
// Fora do render de Server Components o `cache()` do React só repassa a
// chamada; aqui ele vira um memoizador simples por argumento (o mesmo contrato
// que o React aplica dentro de UMA request) para provar que layout + página
// compartilham UMA leitura de sessão e UMA de assinatura.
const { getSession, getOrCreateSubscription, headersFn } = vi.hoisted(() => ({
  getSession: vi.fn(),
  getOrCreateSubscription: vi.fn(),
  headersFn: vi.fn(),
}));

vi.mock('react', () => ({
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const memo = new Map<string, R>();
    return (...args: A) => {
      const key = JSON.stringify(args);
      if (!memo.has(key)) memo.set(key, fn(...args));
      return memo.get(key)!;
    };
  },
}));
vi.mock('next/headers', () => ({ headers: headersFn }));
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession } } }));
vi.mock('@/lib/stripe', () => ({ getOrCreateSubscription }));

import { getSessionCached, getSubscriptionCached } from './session';

describe('W-59 — getSessionCached / getSubscriptionCached', () => {
  beforeEach(() => {
    headersFn.mockResolvedValue(new Headers({ cookie: 'x=1' }));
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    getOrCreateSubscription.mockImplementation(async (id: string) => ({
      userId: id,
      status: 'trialing',
    }));
  });

  it('layout + página leem a sessão UMA vez, com os headers da request', async () => {
    const a = await getSessionCached();
    const b = await getSessionCached();
    expect(a).toBe(b);
    expect(getSession).toHaveBeenCalledTimes(1);
    const arg = getSession.mock.calls[0][0] as { headers: Headers };
    expect(arg.headers.get('cookie')).toBe('x=1');
  });

  it('assinatura memoizada por userId (ids distintos não se misturam)', async () => {
    const a = await getSubscriptionCached('u1');
    const b = await getSubscriptionCached('u1');
    const c = await getSubscriptionCached('u2');
    expect(a).toBe(b);
    expect(c).toMatchObject({ userId: 'u2' });
    expect(getOrCreateSubscription).toHaveBeenCalledTimes(2);
  });
});

// Trava de regressão: layout e páginas de (dashboard) não voltam a chamar a
// sessão/assinatura diretamente (o que duplicaria as queries por navegação).
const DASHBOARD_DIR = fileURLToPath(new URL('../app/(dashboard)/', import.meta.url));

function serverComponentFiles(): string[] {
  const files = ['layout.tsx'];
  for (const d of readdirSync(DASHBOARD_DIR, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const page = join(d.name, 'page.tsx');
    try {
      readFileSync(join(DASHBOARD_DIR, page));
      files.push(page);
    } catch {
      // pasta sem page.tsx
    }
  }
  return files;
}

describe('W-59 — (dashboard) usa as versões em cache', () => {
  for (const file of serverComponentFiles()) {
    it(`${file} não chama auth.api.getSession nem getOrCreateSubscription direto`, () => {
      const source = readFileSync(join(DASHBOARD_DIR, file), 'utf8');
      expect(source).not.toMatch(/auth\.api\.getSession\(/);
      expect(source).not.toMatch(/getOrCreateSubscription\(/);
    });
  }
});
