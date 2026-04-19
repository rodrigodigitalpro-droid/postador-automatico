'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { users, socialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';

export interface OnboardingData {
  nicho: string;
  tom: string;
  idioma: string;
  frequencia: number;
}

export async function completeOnboarding(data: OnboardingData) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user?.id) {
    redirect('/login');
  }

  const userId = session.user.id;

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

  // Marcar onboarding como concluído via Better Auth (invalida cookieCache de 5 min)
  // additionalField onboardingCompleted não está nos tipos gerados — cast necessário
  await auth.api.updateUser({
    headers: await headers(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: { onboardingCompleted: true } as any,
  });

  // Marcar diretamente no banco também (para leitura server-side sem sessão)
  await db
    .update(users)
    .set({ onboardingCompleted: true })
    .where(eq(users.id, userId));

  redirect('/dashboard');
}
