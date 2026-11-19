import { describe, expect, it } from 'vitest';
import { LEGAL_DRAFT_NOTICE, LEGAL_OPERATORS, LEGAL_PLACEHOLDERS, LEGAL_ROUTES } from './legal';

// W-55 — trava o mínimo das páginas legais em rascunho.
describe('páginas legais (W-55)', () => {
  it('lista os operadores que o código usa hoje', () => {
    const nomes = LEGAL_OPERATORS.map((o) => o.nome).join(' | ');
    for (const esperado of [
      'Supabase',
      'Vercel',
      'Stripe',
      'Resend',
      'Cloudflare R2',
      'Google Gemini',
      'Meta',
      'Google',
      'Threads',
      'Trigger.dev',
      'Sentry',
    ]) {
      expect(nomes).toContain(esperado);
    }
    for (const o of LEGAL_OPERATORS) expect(o.finalidade.length).toBeGreaterThan(10);
  });

  it('dados da empresa são placeholders explícitos, nunca valores inventados', () => {
    expect(Object.values(LEGAL_PLACEHOLDERS)).toEqual([
      '[RAZÃO SOCIAL]',
      '[CNPJ]',
      '[ENDEREÇO]',
      '[E-MAIL DO ENCARREGADO]',
      '[FORO]',
    ]);
  });

  it('faixa de rascunho e rotas públicas fixas', () => {
    expect(LEGAL_DRAFT_NOTICE).toBe('RASCUNHO — pendente de revisão do responsável');
    expect(LEGAL_ROUTES).toEqual({ privacidade: '/privacidade', termos: '/termos' });
  });
});
