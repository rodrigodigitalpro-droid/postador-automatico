import { describe, expect, it } from 'vitest';
import {
  accountValuesFromPrefs,
  parseOnboardingPrefs,
  scheduleDaysFromFrequencia,
  serializeOnboardingPrefs,
  type OnboardingPrefs,
} from './onboarding-prefs';

const PREFS: OnboardingPrefs = {
  nicho: 'Saúde e Bem-Estar',
  tom: 'inspirador',
  idioma: 'pt-BR',
  scheduleDays: [1, 3, 5],
};

describe('W-64 — scheduleDaysFromFrequencia', () => {
  it('mapeia as frequências do wizard para dias 0-6', () => {
    expect(scheduleDaysFromFrequencia(1)).toEqual([2]);
    expect(scheduleDaysFromFrequencia(2)).toEqual([2, 4]);
    expect(scheduleDaysFromFrequencia(3)).toEqual([1, 3, 5]);
    expect(scheduleDaysFromFrequencia(5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('7 (ou valor fora do mapa) → null = todos os dias', () => {
    expect(scheduleDaysFromFrequencia(7)).toBeNull();
    expect(scheduleDaysFromFrequencia(4)).toBeNull();
  });
});

describe('W-64 — serialize/parse de user.onboarding_prefs', () => {
  it('ida e volta preserva as prefs', () => {
    expect(parseOnboardingPrefs(serializeOnboardingPrefs(PREFS))).toEqual(PREFS);
    const todos = { ...PREFS, scheduleDays: null };
    expect(parseOnboardingPrefs(serializeOnboardingPrefs(todos))).toEqual(todos);
  });

  it('coluna vazia → null', () => {
    expect(parseOnboardingPrefs(null)).toBeNull();
    expect(parseOnboardingPrefs(undefined)).toBeNull();
    expect(parseOnboardingPrefs('')).toBeNull();
  });

  it('JSON malformado ou não-objeto → null (nunca lança)', () => {
    expect(parseOnboardingPrefs('{nicho:')).toBeNull();
    expect(parseOnboardingPrefs('"texto"')).toBeNull();
    expect(parseOnboardingPrefs('null')).toBeNull();
  });

  it('campo fora do vocabulário → null', () => {
    const base = JSON.parse(serializeOnboardingPrefs(PREFS));
    expect(parseOnboardingPrefs(JSON.stringify({ ...base, tom: 'agressivo' }))).toBeNull();
    expect(parseOnboardingPrefs(JSON.stringify({ ...base, idioma: 'fr-FR' }))).toBeNull();
    expect(parseOnboardingPrefs(JSON.stringify({ ...base, nicho: 'ab' }))).toBeNull();
    expect(parseOnboardingPrefs(JSON.stringify({ ...base, scheduleDays: [7] }))).toBeNull();
    expect(parseOnboardingPrefs(JSON.stringify({ ...base, scheduleDays: '1,3' }))).toBeNull();
  });

  it('scheduleDays ausente → null (todos os dias)', () => {
    const { scheduleDays: _omit, ...semDias } = PREFS;
    expect(parseOnboardingPrefs(JSON.stringify(semDias))?.scheduleDays).toBeNull();
  });
});

describe('W-64 — accountValuesFromPrefs', () => {
  it('converte para colunas de social_accounts (scheduleDays em JSON texto)', () => {
    expect(accountValuesFromPrefs(PREFS)).toEqual({
      nicho: 'Saúde e Bem-Estar',
      tom: 'inspirador',
      idioma: 'pt-BR',
      scheduleDays: '[1,3,5]',
    });
    expect(accountValuesFromPrefs({ ...PREFS, scheduleDays: null }).scheduleDays).toBeNull();
  });

  it('sem prefs → objeto vazio (INSERT usa os defaults do schema)', () => {
    expect(accountValuesFromPrefs(null)).toEqual({});
  });
});
