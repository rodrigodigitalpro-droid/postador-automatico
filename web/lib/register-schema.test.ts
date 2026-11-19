import { describe, expect, it } from 'vitest';
import { registerSchema } from './register-schema';

// W-55 — o cadastro só passa com aceite explícito dos Termos e da Política.
const base = {
  name: 'Ana',
  email: 'ana@exemplo.com',
  password: '12345678',
  confirmPassword: '12345678',
};

describe('registerSchema (W-55)', () => {
  it('aceita o cadastro com acceptTerms marcado', () => {
    expect(registerSchema.safeParse({ ...base, acceptTerms: true }).success).toBe(true);
  });

  it('rejeita acceptTerms desmarcado com a mensagem no campo', () => {
    const r = registerSchema.safeParse({ ...base, acceptTerms: false });
    expect(r.success).toBe(false);
    if (!r.success) {
      const issue = r.error.issues.find((i) => i.path[0] === 'acceptTerms');
      expect(issue?.message).toMatch(/Termos de Uso/);
    }
  });

  it('rejeita cadastro sem o campo acceptTerms', () => {
    expect(registerSchema.safeParse(base).success).toBe(false);
  });

  it('mantém a checagem de senhas iguais', () => {
    const r = registerSchema.safeParse({ ...base, confirmPassword: 'outra-senha', acceptTerms: true });
    expect(r.success).toBe(false);
  });
});
