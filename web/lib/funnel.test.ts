import { describe, expect, it } from 'vitest';
import { FUNNEL_STAGES, computeFunnel, formatRate } from './funnel';

// W-58 — taxas do funil de conversão do /admin.
describe('computeFunnel (W-58)', () => {
  it('calcula taxa etapa-a-etapa e sobre o cadastro', () => {
    const steps = computeFunnel({
      signup: 200,
      emailVerified: 150,
      onboarded: 100,
      socialConnected: 50,
      published: 25,
      subscribed: 5,
    });
    expect(steps.map((s) => s.key)).toEqual(FUNNEL_STAGES.map((s) => s.key));
    expect(steps[0]).toMatchObject({ count: 200, fromPrevious: null, fromTop: 1 });
    expect(steps[1]).toMatchObject({ count: 150, fromPrevious: 0.75, fromTop: 0.75 });
    expect(steps[3]).toMatchObject({ fromPrevious: 0.5, fromTop: 0.25 });
    expect(steps[5]).toMatchObject({ count: 5, fromPrevious: 0.2, fromTop: 0.025 });
  });

  it('sem cadastros: taxas indefinidas, sem divisão por zero', () => {
    const steps = computeFunnel({});
    for (const s of steps) {
      expect(s.count).toBe(0);
      expect(s.fromTop).toBeNull();
      expect(s.fromPrevious).toBeNull();
    }
  });

  it('etapa anterior zerada deixa a taxa da seguinte indefinida', () => {
    const steps = computeFunnel({ signup: 10, emailVerified: 0, onboarded: 0 });
    expect(steps[1].fromPrevious).toBe(0);
    expect(steps[2].fromPrevious).toBeNull();
    expect(steps[2].fromTop).toBe(0);
  });

  it('é defensiva: string numérica do driver, negativos/NaN viram 0 e taxa ≤ 100%', () => {
    const steps = computeFunnel({
      signup: '10',
      emailVerified: 12,
      onboarded: -3,
      socialConnected: Number.NaN,
    });
    expect(steps[0].count).toBe(10);
    expect(steps[1].fromPrevious).toBe(1);
    expect(steps[2].count).toBe(0);
    expect(steps[3].count).toBe(0);
  });
});

describe('formatRate (W-58)', () => {
  it('formata em pt-BR e trata indefinido', () => {
    expect(formatRate(null)).toBe('—');
    expect(formatRate(1)).toBe('100%');
    expect(formatRate(0.425)).toBe('42,5%');
    expect(formatRate(0)).toBe('0%');
  });
});
