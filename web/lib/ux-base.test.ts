import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// W-57 — guarda estática da UX base: boundaries do App Router presentes,
// zoom liberado (WCAG 1.4.4) e campos sem fonte < 16px no mobile (evita o
// zoom automático do iOS ao focar).
const web = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p: string) => readFileSync(web(p), 'utf8');

describe('W-57 — UX base', () => {
  it('painel tem loading.tsx e error.tsx; raiz tem not-found.tsx', () => {
    expect(existsSync(web('app/(dashboard)/loading.tsx'))).toBe(true);
    expect(existsSync(web('app/(dashboard)/error.tsx'))).toBe(true);
    expect(existsSync(web('app/not-found.tsx'))).toBe(true);
  });

  it('error.tsx do painel é client component e captura no Sentry', () => {
    const src = read('app/(dashboard)/error.tsx');
    expect(src.trimStart().startsWith("'use client'")).toBe(true);
    expect(src).toContain('Sentry.captureException(error)');
    expect(src).toContain('reset()');
  });

  it('viewport não bloqueia o zoom', () => {
    const src = read('app/layout.tsx');
    expect(src).not.toMatch(/maximumScale\s*:/);
    expect(src).not.toMatch(/userScalable\s*:/);
  });

  it('Input e Textarea base usam text-base no mobile', () => {
    expect(read('components/ui/input.tsx')).toMatch(/text-base[^"]*md:text-sm/);
    expect(read('components/ui/textarea.tsx')).toMatch(/text-base md:text-sm/);
  });
});
