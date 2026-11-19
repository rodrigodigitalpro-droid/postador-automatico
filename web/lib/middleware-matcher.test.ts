import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROTECTED_ROUTE_PREFIXES, toMatcherPattern } from './protected-routes';

// W-47 — trava de regressão do matcher do middleware.
const WEB_ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Extrai as strings literais do `matcher: [...]` do middleware.ts. */
function readMatcherLiteral(): string[] {
  // Remove comentários de linha (aspas/colchetes neles não viram entrada).
  const source = readFileSync(join(WEB_ROOT, 'middleware.ts'), 'utf8').replace(
    /^\s*\/\/.*$/gm,
    ''
  );
  const block = source.match(/matcher:\s*\[([\s\S]*?)\]/);
  if (!block) throw new Error('matcher não encontrado em middleware.ts');
  return [...block[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
}

/** Pastas de rota de primeiro nível de app/(dashboard) (ignora _privadas). */
function dashboardRouteFolders(): string[] {
  return readdirSync(join(WEB_ROOT, 'app', '(dashboard)'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name);
}

describe('W-47 — matcher do middleware', () => {
  it('o literal do middleware.ts espelha PROTECTED_ROUTE_PREFIXES', () => {
    const literal = readMatcherLiteral();
    expect([...literal].sort()).toEqual(
      PROTECTED_ROUTE_PREFIXES.map(toMatcherPattern).sort()
    );
  });

  it('toda pasta de app/(dashboard) está coberta pelo matcher', () => {
    const folders = dashboardRouteFolders();
    expect(folders.length).toBeGreaterThan(0);
    const literal = readMatcherLiteral();
    const missing = folders.filter((name) => {
      // Route group "(x)" ou segmento dinâmico não viram prefixo de URL fixo:
      // falha explícita pra quem criar, em vez de passar sem cobertura.
      if (/^[([]/.test(name)) return true;
      return !literal.includes(toMatcherPattern(`/${name}`));
    });
    expect(missing).toEqual([]);
  });

  it('/engajar está protegido (x-pathname forjado não fura a suspensão)', () => {
    expect(readMatcherLiteral()).toContain('/engajar/:path*');
  });
});
