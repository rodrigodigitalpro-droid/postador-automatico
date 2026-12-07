import { describe, expect, it } from 'vitest';
import { NAV_SECTIONS, NAV_SECTION_ADMIN, isNavItemActive } from '@/components/nav-sections';

// ============================================================
// P-0010 — regra de destaque do menu: o item mais específico vence.
// ============================================================

const comAdmin = [...NAV_SECTIONS, NAV_SECTION_ADMIN].flatMap((s) => s.items.map((i) => i.href));
const semAdmin = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.href));
const ativos = (pathname: string, hrefs: string[]) => hrefs.filter((h) => isNavItemActive(pathname, h, hrefs));

describe('P-0010 — destaque do menu', () => {
  it('em /admin/dono só "Painel do dono" acende', () => {
    expect(ativos('/admin/dono', comAdmin)).toEqual(['/admin/dono']);
  });
  it('em /admin só "Admin" acende', () => {
    expect(ativos('/admin', comAdmin)).toEqual(['/admin']);
  });
  it('em /admin/outra-coisa o "Admin" continua aceso', () => {
    expect(ativos('/admin/outra-coisa', comAdmin)).toEqual(['/admin']);
  });
  it('rota filha de item sem irmão mais específico segue acesa (/dashboard igual a antes)', () => {
    expect(ativos('/dashboard', semAdmin)).toEqual(['/dashboard']);
    expect(ativos('/dashboard/qualquer', semAdmin)).toEqual(['/dashboard']);
  });
  it('prefixo de texto sem barra não acende (/adminx)', () => {
    expect(ativos('/adminx', comAdmin)).toEqual([]);
  });
});
