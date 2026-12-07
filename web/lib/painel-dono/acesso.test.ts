import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================
// P-0010 — A TRAVA do /admin/dono (spec §4 e §7, itens 1 e 6).
//
// A página roda de verdade; sessão, redirect e banco viram dublês. O
// requireAdmin e o isAdminEmail são os REAIS (lêem process.env.ADMIN_EMAILS),
// então o fail-closed é provado de ponta a ponta:
// - sem sessão ou sem admin: redireciona e o banco NÃO é tocado;
// - com admin: tudo roda numa transação READ ONLY e TODA consulta filtra pelo
//   userId da sessão (o SQL de cada WHERE é renderizado e conferido); um
//   userId na URL é ignorado.
// ============================================================

const h = vi.hoisted(() => {
  const chamadas: string[] = [];
  const configs: unknown[] = [];
  const filtros: unknown[] = [];

  // Cadeia do drizzle: qualquer método devolve a cadeia; .where() guarda o
  // filtro; o await resolve [] (banco vazio).
  function cadeia(): unknown {
    const proxy: unknown = new Proxy(
      {},
      {
        get(_alvo, prop) {
          if (prop === 'then') return (resolver: (v: unknown) => void) => resolver([]);
          if (typeof prop === 'symbol') return undefined;
          if (prop === 'where') {
            return (filtro: unknown) => {
              filtros.push(filtro);
              return proxy;
            };
          }
          return () => proxy;
        },
      },
    );
    return proxy;
  }

  const tx: Record<string, unknown> = {};
  tx.select = () => {
    chamadas.push('select');
    return cadeia();
  };
  // Savepoint: roda o bloco no mesmo dublê.
  tx.transaction = async (fn: (t: unknown) => unknown) => fn(tx);

  const db = new Proxy(
    {},
    {
      get(_alvo, prop) {
        if (typeof prop === 'symbol' || prop === 'then') return undefined;
        if (prop === 'transaction') {
          return async (fn: (t: unknown) => unknown, config: unknown) => {
            chamadas.push('transaction');
            configs.push(config);
            return fn(tx);
          };
        }
        // Qualquer acesso direto fora da transação conta como toque no banco.
        return () => {
          chamadas.push(`db.${prop}`);
          return cadeia();
        };
      },
    },
  );

  return {
    db,
    chamadas,
    configs,
    filtros,
    getSession: vi.fn(),
    headers: vi.fn(async () => new Headers()),
    redirect: vi.fn((url: string): never => {
      throw new Error(`NEXT_REDIRECT ${url}`);
    }),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: h.headers }));
vi.mock('next/navigation', () => ({ redirect: h.redirect }));
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock('@/lib/db', () => ({ db: h.db }));

import PainelDonoPage from '@/app/(dashboard)/admin/dono/page';
import { lerPainelDono } from '@/lib/painel-dono/consultas';

const DONO = { id: 'user-dono', email: 'dono@exemplo.test' };
const envOriginal = process.env.ADMIN_EMAILS;
let espiaoErro: { mockRestore(): void };

beforeEach(() => {
  vi.clearAllMocks();
  h.chamadas.length = 0;
  h.configs.length = 0;
  h.filtros.length = 0;
  process.env.ADMIN_EMAILS = DONO.email;
  espiaoErro = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  espiaoErro.mockRestore();
  if (envOriginal === undefined) delete process.env.ADMIN_EMAILS;
  else process.env.ADMIN_EMAILS = envOriginal;
});

const chamarPagina = () =>
  (PainelDonoPage as unknown as (p: unknown) => Promise<unknown>)({
    searchParams: Promise.resolve({ userId: 'user-outro', email: 'cliente@exemplo.test' }),
  });

const dialeto = new PgDialect();
const paramsDe = (filtro: unknown) => dialeto.sqlToQuery(filtro as SQL).params;

describe('P-0010 — a trava vem antes de qualquer consulta', () => {
  it('sem sessão: vai para /login e o banco não é tocado', async () => {
    h.getSession.mockResolvedValue(null);
    await expect(chamarPagina()).rejects.toThrow('NEXT_REDIRECT /login');
    expect(h.chamadas).toEqual([]);
  });

  it('logado sem admin: vai para /dashboard e o banco não é tocado', async () => {
    h.getSession.mockResolvedValue({ user: { id: 'user-cliente', email: 'cliente@exemplo.test' } });
    await expect(chamarPagina()).rejects.toThrow('NEXT_REDIRECT /dashboard');
    expect(h.chamadas).toEqual([]);
  });

  it('ADMIN_EMAILS vazio: nem o e-mail do dono passa (fail-closed)', async () => {
    process.env.ADMIN_EMAILS = '';
    h.getSession.mockResolvedValue({ user: DONO });
    await expect(chamarPagina()).rejects.toThrow('NEXT_REDIRECT /dashboard');
    expect(h.chamadas).toEqual([]);
  });
});

describe('P-0010 — com admin: só leitura e só a conta logada', () => {
  beforeEach(() => {
    h.getSession.mockResolvedValue({ user: DONO });
  });

  it('a página renderiza, numa transação READ ONLY, sem acesso direto ao db', async () => {
    await expect(chamarPagina()).resolves.toBeTruthy();
    expect(h.redirect).not.toHaveBeenCalled();
    expect(h.chamadas[0]).toBe('transaction');
    expect(h.configs).toEqual([{ accessMode: 'read only' }]);
    expect(h.chamadas.filter((c) => c.startsWith('db.'))).toEqual([]);
  });

  it('todo WHERE filtra pelo userId da sessão; o userId da URL é ignorado', async () => {
    await chamarPagina();
    expect(h.filtros.length).toBeGreaterThan(10);
    for (const filtro of h.filtros) {
      const params = paramsDe(filtro);
      expect(params, `filtro sem o userId da sessão: ${JSON.stringify(params)}`).toContain(DONO.id);
      expect(params).not.toContain('user-outro');
    }
  });

  it('banco vazio: a leitura não quebra e não inventa número', async () => {
    const p = await lerPainelDono(DONO.id, new Date('2026-12-06T21:30:00Z'));
    expect(p.falhaGeral).toBeNull();
    expect(p.d1.estado).toBe('sem_dado');
    expect(p.d5.estado).toBe('nao_se_calcula');
    expect(p.d6.estado).toBe('nao_se_calcula');
    expect(p.a5.motivo).toMatch(/cofre/);
    expect(JSON.stringify(p)).not.toMatch(/Infinity|NaN/);
  });
});

// ------------------------------------------------------------
// Zero escrita (spec §7, item 6): contrato estático sobre o código.
// ------------------------------------------------------------
const ler = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('P-0010 — zero escrita no painel do dono', () => {
  const arquivos = {
    'consultas.ts': ler('./consultas.ts'),
    'calculos.ts': ler('./calculos.ts'),
    'page.tsx': ler('../../app/(dashboard)/admin/dono/page.tsx'),
  };

  for (const [nome, fonte] of Object.entries(arquivos)) {
    it(`${nome}: nenhum insert, update, delete ou .set(`, () => {
      const codigo = semComentarios(fonte);
      expect(codigo).not.toMatch(/\.(insert|update|delete)\s*\(/);
      expect(codigo).not.toMatch(/\.set\s*\(/);
      expect(codigo).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    });
  }

  it('consultas.ts roda na transação read only e não seleciona token', () => {
    const codigo = semComentarios(arquivos['consultas.ts']);
    expect(codigo).toMatch(/accessMode:\s*'read only'/);
    expect(codigo).not.toMatch(/accessToken|refreshToken|stripe/i);
  });

  it('falhas da semana pela data do envio, nunca por publications.updated_at (dono, 06/12)', () => {
    const codigo = semComentarios(arquivos['consultas.ts']);
    expect(codigo).toMatch(/coalesce\(\$\{publicationTargets\.publishedAt\}, \$\{publicationTargets\.createdAt\}\)/);
    expect(codigo).not.toMatch(/publications\.updatedAt/);
  });

  it('page.tsx: requireAdmin é a primeira instrução e a página não lê searchParams', () => {
    const codigo = semComentarios(arquivos['page.tsx']);
    const corpo = codigo.slice(codigo.indexOf('export default async function'));
    const primeira = corpo.slice(corpo.indexOf('{') + 1).trim().split('\n')[0].trim();
    expect(primeira).toBe('const session = await requireAdmin();');
    expect(codigo).not.toMatch(/searchParams/);
  });
});
