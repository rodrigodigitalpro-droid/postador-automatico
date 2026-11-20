'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { users, socialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { toUserMessage } from '@/lib/action-error';
import {
  VALID_IDIOMAS,
  VALID_TOMS,
  accountValuesFromPrefs,
  scheduleDaysFromFrequencia,
  serializeOnboardingPrefs,
  type OnboardingPrefs,
} from '@/lib/onboarding-prefs';

// F3 (M-108) — nicho deixou de ser enum de slugs: é campo LIVRE (contrato do
// Settings). O onboarding grava o LABEL humano ou o texto de 'Outro'; a lista de
// slugs antiga foi removida por não ter mais consumidor.

// W-64 — VALID_TOMS/VALID_IDIOMAS e scheduleDaysFromFrequencia moraram aqui;
// foram para lib/onboarding-prefs.ts (compartilhados com os callbacks OAuth).

const onboardingSchema = z.object({
  // F3 (M-108) — nicho é campo LIVRE, mesmo contrato do Settings (input de texto):
  // 'Outro' vira texto do usuário e os demais gravam o LABEL humano ('Saúde e
  // Bem-Estar'), que casa melhor por substring no registro do motor que o slug.
  nicho: z.string().trim().min(3).max(200),
  tom: z.enum(VALID_TOMS),
  idioma: z.enum(VALID_IDIOMAS),
  // F1 (M-108) — 'frequencia' aceito-e-ignorado (como no Settings): a fonte de
  // verdade da agenda é scheduleDays, derivado abaixo. Manter o campo aceito
  // evita quebrar submits antigos/campos residuais.
  frequencia: z.coerce.number().int().min(1).max(7).optional(),
});

// W-56 — a action devolve o erro em vez de lançar: antes o `throw` sumia no
// startTransition do cliente e o botão só parava de girar, sem aviso nenhum.
// No sucesso não retorna — o redirect('/dashboard') navega.
export type CompleteOnboardingResult = { success: false; error: string };

export async function completeOnboarding(
  rawData: unknown
): Promise<CompleteOnboardingResult | void> {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user?.id) {
    redirect('/login');
  }

  const parsed = onboardingSchema.safeParse(rawData);
  if (!parsed.success) {
    return {
      success: false,
      error: 'Alguns dados do onboarding estão inválidos. Revise os passos e tente de novo.',
    };
  }

  const data = parsed.data;
  const userId = session.user.id;

  // P1.11 — variante NÃO-bloqueante: gravamos o onboarding normalmente mesmo
  // SEM nenhuma rede conectada. Bloquear o skip (exigir conexão pra concluir) é
  // decisão de produto pendente (pergunta aberta 3 da auditoria). Enquanto isso,
  // o dashboard vazio mostra um empty-state proeminente com CTA de conexão, em
  // vez de nascer eternamente vazio sem caminho de saída (churn de 1ª sessão).

  // Atualizar social_accounts com as preferências do usuário (se existir conta
  // conectada); sem conta, guardar em user.onboarding_prefs (W-64).
  // W-56 — falha de banco vira mensagem saneada (detalhe só no log/Sentry).
  // O redirect fica FORA do try: ele lança NEXT_REDIRECT de propósito.
  try {
    // F1 (M-108) — deriva os dias da agenda da escolha de frequência e grava
    // scheduleDays (fonte de verdade consumida pelo cron), em vez de gravar
    // 'frequencia' (coluna morta que nenhum motor lia).
    const prefs: OnboardingPrefs = {
      nicho: data.nicho,
      tom: data.tom,
      idioma: data.idioma,
      scheduleDays: scheduleDaysFromFrequencia(data.frequencia ?? 3),
    };

    const existingSocialAccounts = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(eq(socialAccounts.userId, userId));

    if (existingSocialAccounts.length > 0) {
      await db
        .update(socialAccounts)
        .set(accountValuesFromPrefs(prefs))
        .where(eq(socialAccounts.userId, userId));
    }

    // W-64 — antes, sem conta conectada as escolhas se perdiam (a conta ligada
    // depois nascia sem nicho/tom). Agora ficam pendentes no usuário e os
    // callbacks OAuth aplicam-nas no INSERT da conta nova (requer 0022). Com
    // conta já aplicada acima, a coluna é limpa para não reaplicar prefs velhas.
    // Única fonte de verdade — o banco.
    await db
      .update(users)
      .set({
        onboardingCompleted: true,
        onboardingPrefs:
          existingSocialAccounts.length > 0 ? null : serializeOnboardingPrefs(prefs),
      })
      .where(eq(users.id, userId));

    // M-65: força o refresh do cache de sessão (cookieCache de 5 min do Better
    // Auth). Sem isto, o /dashboard ainda leria onboardingCompleted=false do
    // cookie por até 5 min e rebateria entre /dashboard e /onboarding no primeiro
    // acesso. disableCookieCache relê do banco e regrava o cookie com o valor novo.
    await auth.api.getSession({
      headers: await headers(),
      query: { disableCookieCache: true },
    });
  } catch (err) {
    return {
      success: false,
      error: toUserMessage(
        err,
        'Não foi possível salvar suas preferências agora. Tente de novo em instantes.',
        'completeOnboarding'
      ),
    };
  }

  redirect('/dashboard');
}
