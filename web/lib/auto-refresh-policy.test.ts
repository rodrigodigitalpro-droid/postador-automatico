import { describe, expect, it } from 'vitest';
import {
  IDLE_INTERVAL_MS,
  IDLE_PAUSE_AFTER_MS,
  IN_FLIGHT_INTERVAL_MS,
  RADAR_ENRICH_WINDOW_MS,
  hasInFlightPublication,
  hasRadarCandidateInFlight,
  nextIntervalMs,
} from './auto-refresh-policy';

// W-60 — política do AutoRefresh adaptativo.
describe('nextIntervalMs', () => {
  it('15 s com item em trânsito', () => {
    expect(nextIntervalMs({ inFlight: true, idleMs: 0 })).toBe(15_000);
    expect(IN_FLIGHT_INTERVAL_MS).toBe(15_000);
  });

  it('120 s sem nada em trânsito', () => {
    expect(nextIntervalMs({ inFlight: false, idleMs: 30_000 })).toBe(120_000);
    expect(IDLE_INTERVAL_MS).toBe(120_000);
  });

  it('pausa (null) após 10 min sem interação, mesmo com item em trânsito', () => {
    expect(IDLE_PAUSE_AFTER_MS).toBe(600_000);
    expect(nextIntervalMs({ inFlight: false, idleMs: 600_000 })).toBeNull();
    expect(nextIntervalMs({ inFlight: true, idleMs: 600_001 })).toBeNull();
    expect(nextIntervalMs({ inFlight: true, idleMs: 599_999 })).toBe(15_000);
  });

  it('pausa com a aba oculta', () => {
    expect(nextIntervalMs({ inFlight: true, idleMs: 0, hidden: true })).toBeNull();
    expect(nextIntervalMs({ inFlight: false, idleMs: 0, hidden: false })).toBe(120_000);
  });
});

describe('hasInFlightPublication', () => {
  it('true só com regenerating/publishing', () => {
    expect(hasInFlightPublication([{ status: 'pending' }, { status: 'approved' }])).toBe(false);
    expect(hasInFlightPublication([{ status: 'pending' }, { status: 'regenerating' }])).toBe(true);
    expect(hasInFlightPublication([{ status: 'publishing' }])).toBe(true);
    expect(hasInFlightPublication([])).toBe(false);
  });
});

describe('hasRadarCandidateInFlight', () => {
  const now = Date.parse('2026-11-19T12:00:00Z');
  const recent = new Date(now - 60_000);
  const old = new Date(now - RADAR_ENRICH_WINDOW_MS - 1);

  it('candidato new recente sem frase = em trânsito', () => {
    expect(
      hasRadarCandidateInFlight([{ status: 'new', suggestedPhrase: null, discoveredAt: recent }], now),
    ).toBe(true);
    expect(
      hasRadarCandidateInFlight([{ status: 'new', suggestedPhrase: '   ', discoveredAt: recent.toISOString() }], now),
    ).toBe(true);
  });

  it('com frase, antigo, falho ou sem data = parado', () => {
    expect(
      hasRadarCandidateInFlight(
        [
          { status: 'new', suggestedPhrase: 'frase pronta', discoveredAt: recent },
          { status: 'new', suggestedPhrase: null, discoveredAt: old },
          { status: 'failed', suggestedPhrase: null, discoveredAt: recent },
          { status: 'new', suggestedPhrase: null, discoveredAt: null },
        ],
        now,
      ),
    ).toBe(false);
  });
});
