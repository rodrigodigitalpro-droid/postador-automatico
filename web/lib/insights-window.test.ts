import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INSIGHTS_PERIOD,
  delta,
  formatDelta,
  parsePeriod,
  periodBounds,
  splitWindows,
} from './insights-window';

// W-61 — janela temporal e comparação do /insights.
const NOW = new Date('2026-11-19T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);

describe('parsePeriod (W-61)', () => {
  it('aceita 7|30|90|all e cai no padrão 30 para o resto', () => {
    expect(parsePeriod('7')).toBe('7');
    expect(parsePeriod('90')).toBe('90');
    expect(parsePeriod('all')).toBe('all');
    expect(parsePeriod(['30', '7'])).toBe('30');
    expect(parsePeriod(undefined)).toBe(DEFAULT_INSIGHTS_PERIOD);
    expect(parsePeriod('365')).toBe('30');
    expect(parsePeriod('')).toBe('30');
  });
});

describe('periodBounds (W-61)', () => {
  it('a query começa em 2× a janela para trazer o período anterior', () => {
    const b = periodBounds('7', NOW);
    expect(b.since?.toISOString()).toBe(daysAgo(7).toISOString());
    expect(b.prevSince?.toISOString()).toBe(daysAgo(14).toISOString());
  });
  it('"all" não tem janela', () => {
    expect(periodBounds('all', NOW)).toEqual({ since: null, prevSince: null });
  });
});

describe('splitWindows (W-61)', () => {
  const rows = [
    { id: 'a', publishedAt: daysAgo(1) },
    { id: 'b', publishedAt: daysAgo(29) },
    { id: 'c', publishedAt: daysAgo(30) }, // borda: início do atual (inclusivo)
    { id: 'd', publishedAt: daysAgo(45) },
    { id: 'e', publishedAt: daysAgo(60) }, // borda: início do anterior (inclusivo)
    { id: 'f', publishedAt: daysAgo(61) }, // fora das duas janelas
    { id: 'g', publishedAt: null },
  ];

  it('separa atual e anterior, com bordas inclusivas no início', () => {
    const { current, previous } = splitWindows(rows, '30', NOW);
    expect(current.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(previous.map((r) => r.id)).toEqual(['d', 'e']);
  });

  it('"all" põe tudo no atual (inclusive sem data) e nada no anterior', () => {
    const { current, previous } = splitWindows(rows, 'all', NOW);
    expect(current).toHaveLength(rows.length);
    expect(previous).toEqual([]);
  });

  it('linha sem publishedAt fica fora das janelas com data', () => {
    const { current, previous } = splitWindows(rows, '7', NOW);
    expect(current.map((r) => r.id)).toEqual(['a']);
    expect(previous).toEqual([]);
  });
});

describe('delta / formatDelta (W-61)', () => {
  it('calcula a variação relativa', () => {
    expect(delta(12, 10)).toBeCloseTo(0.2);
    expect(delta(5, 10)).toBeCloseTo(-0.5);
    expect(delta(10, 10)).toBe(0);
  });
  it('sem base de comparação → null', () => {
    expect(delta(10, 0)).toBeNull();
    expect(delta(10, null)).toBeNull();
    expect(delta(null, 10)).toBeNull();
  });
  it('formata com sinal', () => {
    expect(formatDelta(0.2)).toBe('+20%');
    expect(formatDelta(-0.084)).toBe('−8%');
    expect(formatDelta(0.001)).toBe('0%');
    expect(formatDelta(null)).toBeNull();
  });
});
