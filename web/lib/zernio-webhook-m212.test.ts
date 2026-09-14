// M-212 — o webhook grava a falha de CAPACIDADE com o mesmo prefixo que o
// motor ([capacidade]); a guarda diária e o painel leem a causa sem parsear
// a frase do provedor. Caso real: TikTok 0/32 de 03 a 13/09/2026, todos com
// "direct posting is at capacity" gravados como falha muda.
import { describe, it, expect } from 'vitest';
import { formatPlatformFailure, isZernioCapacityError } from './zernio-webhook';

const AT_CAPACITY =
  'TikTok direct posting is at capacity right now. Use tiktokSettings.draft: true to deliver via Creator Inbox, or try again in a few hours as capacity frees up.';

describe('formatPlatformFailure (M-212)', () => {
  it('capacidade → prefixo [capacidade] + o motivo literal + a saída', () => {
    const r = formatPlatformFailure('tiktok', AT_CAPACITY);
    expect(r.startsWith('Zernio/tiktok: [capacidade]')).toBe(true);
    expect(r).toContain('at capacity');
    expect(r).toContain('ZERNIO_TIKTOK_DRAFT_FALLBACK');
  });

  it('outra falha → formato do M-142, sem prefixo', () => {
    expect(formatPlatformFailure('tiktok', 'spam_risk')).toBe('Zernio/tiktok: spam_risk');
  });

  it('sem detalhe → "falha permanente na rede"', () => {
    expect(formatPlatformFailure('linkedin', null)).toBe(
      'Zernio/linkedin: falha permanente na rede',
    );
  });

  it('isZernioCapacityError espelha o critério do motor', () => {
    expect(isZernioCapacityError(AT_CAPACITY)).toBe(true);
    expect(isZernioCapacityError('duplicate')).toBe(false);
    expect(isZernioCapacityError(null)).toBe(false);
  });
});
