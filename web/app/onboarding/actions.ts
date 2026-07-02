'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { users, socialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';

const VALID_NICHOS = [
  'saude_bem_estar', 'fitness', 'alimentacao', 'estetica', 'moda',
  'empreendedorismo', 'marketing_digital', 'financas', 'educacao',
  'inteligência artificial', 'tecnologia', 'fotografia', 'culinaria', 'pets', 'viagens', 'outro',
] as const;

// M-68 — vocabulário ÚNICO, espelha src/schemas/client-config.ts (motor) e o
// Settings. Antes era disjunto → o motor descartava a escolha (normalizeTom/Idioma).
const VALID_TOMS = ['formal', 'casual', 'inspirador', 'humoristico'] as const;

const VALID_IDIOMAS = ['pt-BR', 'en-US', 'es-ES'] as const;

const onboardingSchema = z.object({
  nicho: z.enum(VALID_NICHOS),
  tom: z.enum(VALID_TOMS),
  idioma: z.enum(VALID_IDIOMAS),
  frequencia: z.number().int().min(1).max(7),
});

export async function completeOnboarding(rawData: unknown) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = onboardingSchema.safeParse(rawData);
  if (!parsed.success) {
    throw new Error('Dados de onboarding inválidos');
  }

  const data = parsed.data;
  const userId = session.user.id;

  // P1.11 — variante NÃO-bloqueante: gravamos o onboarding normalmente mesmo
  // SEM nenhuma rede conectada. Bloquear o skip (exigir conexão pra concluir) é
  // decisão de produto pendente (pergunta aberta 3 da auditoria). Enquanto isso,
  // o dashboard vazio mostra um empty-state proeminente com CTA de conexão, em
  // vez de nascer eternamente vazio sem caminho de saída (churn de 1ª sessão).

  // Atualizar social_accounts com as preferências do usuário (se existir conta conectada)
  const existingSocialAccounts = await db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.userId, userId));

  if (existingSocialAccounts.length > 0) {
    await db
      .update(socialAccounts)
      .set({
        nicho: data.nicho,
        tom: data.tom,
        idioma: data.idioma,
        frequencia: data.frequencia,
      })
      .where(eq(socialAccounts.userId, userId));
  }

  // Única fonte de verdade — o banco.
  await db
    .update(users)
    .set({ onboardingCompleted: true })
    .where(eq(users.id, userId));

  // M-65: força o refresh do cache de sessão (cookieCache de 5 min do Better
  // Auth). Sem isto, o /dashboard ainda leria onboardingCompleted=false do
  // cookie por até 5 min e rebateria entre /dashboard e /onboarding no primeiro
  // acesso. disableCookieCache relê do banco e regrava o cookie com o valor novo.
  await auth.api.getSession({
    headers: await headers(),
    query: { disableCookieCache: true },
  });

  redirect('/dashboard');
}
