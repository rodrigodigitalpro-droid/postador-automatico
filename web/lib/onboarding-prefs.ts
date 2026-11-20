// ============================================================
// W-64 — PREFERÊNCIAS DO ONBOARDING SEM CONTA CONECTADA.
//
// PORQUÊ: o onboarding só gravava nicho/tom/idioma/frequência quando já havia
// social_account; quem pulava a conexão perdia as escolhas e a conta conectada
// depois nascia sem nicho (o motor gerava genérico). Agora, sem conta, as
// preferências vão em JSON para user.onboarding_prefs (migração 0022) e os
// callbacks OAuth aplicam-nas no INSERT da conta nova e limpam a coluna.
//
// PURA (sem I/O) para ser testada sem banco.
// ============================================================

// M-68 — vocabulário ÚNICO, espelha src/schemas/client-config.ts (motor) e o
// Settings. Antes era disjunto → o motor descartava a escolha (normalizeTom/Idioma).
export const VALID_TOMS = ['formal', 'casual', 'inspirador', 'humoristico'] as const;

export const VALID_IDIOMAS = ['pt-BR', 'en-US', 'es-ES'] as const;

export type OnboardingPrefs = {
  nicho: string;
  tom: (typeof VALID_TOMS)[number];
  idioma: (typeof VALID_IDIOMAS)[number];
  // Dias 0-6 (0=domingo); null = todos os dias (mesma semântica do motor).
  scheduleDays: number[] | null;
};

// F1 (M-108) — mapeia a escolha de frequência do onboarding para os dias 0-6
// (0=domingo..6=sábado, mesma semântica de scheduleDays no motor/Settings).
// 7 = todos os dias → null (o motor trata "sem dias marcados" = todos os dias).
export function scheduleDaysFromFrequencia(frequencia: number): number[] | null {
  switch (frequencia) {
    case 1:
      return [2]; // terça
    case 2:
      return [2, 4]; // terça e quinta
    case 3:
      return [1, 3, 5]; // seg, qua, sex
    case 5:
      return [1, 2, 3, 4, 5]; // seg a sex
    case 7:
    default:
      return null; // todos os dias
  }
}

/** Serializa para a coluna user.onboarding_prefs. */
export function serializeOnboardingPrefs(prefs: OnboardingPrefs): string {
  return JSON.stringify(prefs);
}

/**
 * Lê user.onboarding_prefs. Qualquer coisa malformada (JSON inválido, campo
 * fora do vocabulário) → null: melhor a conta nascer sem prefs do que gravar
 * lixo que o motor descartaria.
 */
export function parseOnboardingPrefs(raw: string | null | undefined): OnboardingPrefs | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;

  const nicho = typeof v.nicho === 'string' ? v.nicho.trim() : '';
  if (nicho.length < 3 || nicho.length > 200) return null;
  if (!(VALID_TOMS as readonly unknown[]).includes(v.tom)) return null;
  if (!(VALID_IDIOMAS as readonly unknown[]).includes(v.idioma)) return null;

  let scheduleDays: number[] | null = null;
  if (v.scheduleDays !== null && v.scheduleDays !== undefined) {
    if (
      !Array.isArray(v.scheduleDays) ||
      !v.scheduleDays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    ) {
      return null;
    }
    scheduleDays = v.scheduleDays as number[];
  }

  return {
    nicho,
    tom: v.tom as OnboardingPrefs['tom'],
    idioma: v.idioma as OnboardingPrefs['idioma'],
    scheduleDays,
  };
}

/**
 * Colunas de social_accounts derivadas das prefs (scheduleDays vai como JSON
 * em texto, igual ao Settings). Prefs ausentes → objeto vazio (INSERT usa os
 * defaults do schema).
 */
export function accountValuesFromPrefs(prefs: OnboardingPrefs | null): {
  nicho?: string;
  tom?: string;
  idioma?: string;
  scheduleDays?: string | null;
} {
  if (!prefs) return {};
  return {
    nicho: prefs.nicho,
    tom: prefs.tom,
    idioma: prefs.idioma,
    scheduleDays: prefs.scheduleDays === null ? null : JSON.stringify(prefs.scheduleDays),
  };
}
