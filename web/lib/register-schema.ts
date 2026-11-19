// ============================================================
// W-55 — schema do cadastro por e-mail, fora da página (client component) para
// o teste em lib/register-schema.test.ts travar o aceite OBRIGATÓRIO dos Termos
// e da Política de Privacidade.
// ============================================================

import { z } from 'zod';

export const registerSchema = z
  .object({
    name: z.string().min(1, 'Este campo é obrigatório'),
    email: z.string().email('Digite um email válido'),
    password: z.string().min(8, 'A senha deve ter pelo menos 8 caracteres'),
    confirmPassword: z.string(),
    // W-55 — aceite explícito; checkbox desmarcado bloqueia o envio.
    acceptTerms: z.boolean().refine((v) => v === true, {
      message: 'Você precisa aceitar os Termos de Uso e a Política de Privacidade',
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'As senhas não coincidem',
    path: ['confirmPassword'],
  });

export type RegisterValues = z.infer<typeof registerSchema>;
