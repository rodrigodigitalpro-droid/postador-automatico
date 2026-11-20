import { describe, expect, it } from 'vitest';
import {
  STRATEGY_DAILY_LIMIT_DEFAULT,
  isGenWindowExpired,
  nextGenState,
  parseStrategyDailyLimit,
} from './strategy-gen-limit';

// W-65 — teto diário de generateStrategy.
const NOW = new Date('2026-11-19T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000);

describe('parseStrategyDailyLimit (W-65)', () => {
  it('ausente, vazio ou inválido cai no padrão 5', () => {
    expect(STRATEGY_DAILY_LIMIT_DEFAULT).toBe(5);
    for (const raw of [undefined, null, '', '  ', 'abc', '-3', '2.5', '0']) {
      expect(parseStrategyDailyLimit(raw)).toBe(5);
    }
  });

  it('aceita inteiro positivo', () => {
    expect(parseStrategyDailyLimit('1')).toBe(1);
    expect(parseStrategyDailyLimit(' 20 ')).toBe(20);
  });
});

describe('isGenWindowExpired (W-65)', () => {
  it('janela nula está vencida', () => {
    expect(isGenWindowExpired(null, NOW)).toBe(true);
  });

  it('dentro de 24 h não vence; depois de 24 h vence', () => {
    expect(isGenWindowExpired(hoursAgo(1), NOW)).toBe(false);
    expect(isGenWindowExpired(hoursAgo(24), NOW)).toBe(false);
    expect(isGenWindowExpired(hoursAgo(24.01), NOW)).toBe(true);
  });
});

describe('nextGenState (W-65)', () => {
  it('primeira geração abre a janela com contagem 1', () => {
    expect(nextGenState({ genCount: 0, genWindowStart: null }, NOW, 5)).toEqual({
      allowed: true,
      genCount: 1,
      genWindowStart: NOW,
    });
  });

  it('dentro da janela soma 1 e mantém o início', () => {
    const start = hoursAgo(3);
    expect(nextGenState({ genCount: 2, genWindowStart: start }, NOW, 5)).toEqual({
      allowed: true,
      genCount: 3,
      genWindowStart: start,
    });
  });

  it('no teto, dentro da janela, bloqueia', () => {
    expect(nextGenState({ genCount: 5, genWindowStart: hoursAgo(3) }, NOW, 5)).toEqual({
      allowed: false,
    });
  });

  it('no teto, com janela vencida, recomeça em 1', () => {
    expect(nextGenState({ genCount: 5, genWindowStart: hoursAgo(25) }, NOW, 5)).toEqual({
      allowed: true,
      genCount: 1,
      genWindowStart: NOW,
    });
  });

  it('sequência de 5 cabe, a 6ª é barrada', () => {
    let state = { genCount: 0, genWindowStart: null as Date | null };
    for (let i = 1; i <= 5; i++) {
      const r = nextGenState(state, NOW, 5);
      expect(r.allowed).toBe(true);
      if (r.allowed) state = { genCount: r.genCount, genWindowStart: r.genWindowStart };
    }
    expect(nextGenState(state, NOW, 5).allowed).toBe(false);
  });
});
