import { describe, expect, it } from 'vitest';
import { canPresignVideo, effectiveUsedThisMonth } from './video-presign';

describe('W-48 — canPresignVideo', () => {
  it('sem direito (trial vencido/sem plano) = bloqueia por paywall, mesmo com cota', () => {
    expect(canPresignVideo({ entitled: false, used: 0, limit: 30 })).toEqual({
      ok: false,
      reason: 'paywall',
    });
  });

  it('com direito e cota sobrando = libera', () => {
    expect(canPresignVideo({ entitled: true, used: 29, limit: 30 })).toEqual({ ok: true });
  });

  it('cota exatamente no limite = bloqueia (mesmo lt do incremento atômico)', () => {
    expect(canPresignVideo({ entitled: true, used: 30, limit: 30 })).toEqual({
      ok: false,
      reason: 'quota',
    });
  });

  it('cota acima do limite = bloqueia', () => {
    expect(canPresignVideo({ entitled: true, used: 31, limit: 30 })).toEqual({
      ok: false,
      reason: 'quota',
    });
  });

  it('limite Infinity = ilimitado', () => {
    expect(canPresignVideo({ entitled: true, used: 10_000, limit: Infinity })).toEqual({ ok: true });
  });

  it('limite 0 = bloqueia', () => {
    expect(canPresignVideo({ entitled: true, used: 0, limit: 0 })).toEqual({
      ok: false,
      reason: 'quota',
    });
  });

  it('paywall tem precedência sobre cota', () => {
    expect(canPresignVideo({ entitled: false, used: 99, limit: 30 })).toEqual({
      ok: false,
      reason: 'paywall',
    });
  });
});

describe('W-48 — effectiveUsedThisMonth', () => {
  const monthStart = new Date('2026-11-01T00:00:00.000Z');

  it('reset neste mês = usa o contador', () => {
    expect(effectiveUsedThisMonth(12, new Date('2026-11-03T00:00:00.000Z'), monthStart)).toBe(12);
    expect(effectiveUsedThisMonth(5, monthStart, monthStart)).toBe(5);
  });

  it('reset em mês anterior = 0 (o reset condicional zeraria)', () => {
    expect(effectiveUsedThisMonth(30, new Date('2026-10-31T23:59:59.000Z'), monthStart)).toBe(0);
  });

  it('reset nunca feito = 0', () => {
    expect(effectiveUsedThisMonth(30, null, monthStart)).toBe(0);
  });

  it('contador nulo = 0', () => {
    expect(effectiveUsedThisMonth(null, monthStart, monthStart)).toBe(0);
  });
});
