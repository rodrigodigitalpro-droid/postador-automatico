import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/db/schema';
import { accountValuesFromPrefs, parseOnboardingPrefs } from '@/lib/onboarding-prefs';

// W-64 — I/O dos callbacks OAuth em torno de user.onboarding_prefs (requer 0022).
// A lógica pura (parse/aplicação) fica em onboarding-prefs.ts.

/**
 * Colunas de social_accounts a aplicar no INSERT da conta nova (`values` vazio
 * se não há prefs pendentes). `pending` = a coluna tinha algo (mesmo malformado),
 * ou seja, precisa ser limpa depois do INSERT.
 */
export async function pendingOnboardingAccountValues(userId: string) {
  const [row] = await db
    .select({ prefs: users.onboardingPrefs })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return {
    values: accountValuesFromPrefs(parseOnboardingPrefs(row?.prefs)),
    pending: row?.prefs != null,
  };
}

/** Limpa as prefs pendentes depois que a conta foi criada com elas. */
export async function clearPendingOnboardingPrefs(userId: string): Promise<void> {
  await db.update(users).set({ onboardingPrefs: null }).where(eq(users.id, userId));
}
