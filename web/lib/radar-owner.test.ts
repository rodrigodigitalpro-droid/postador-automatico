import { afterEach, describe, expect, it } from 'vitest';
import { isRadarOwner, RADAR_NOT_AVAILABLE_MESSAGE } from './radar-owner';

describe('W-46 — isRadarOwner', () => {
  const original = process.env.VIRAL_RADAR_USER_ID;
  afterEach(() => {
    if (original === undefined) delete process.env.VIRAL_RADAR_USER_ID;
    else process.env.VIRAL_RADAR_USER_ID = original;
  });

  it('o usuário do env é o dono (tolera espaços no env)', () => {
    process.env.VIRAL_RADAR_USER_ID = '  user-fundador ';
    expect(isRadarOwner('user-fundador')).toBe(true);
  });

  it('outro usuário não é dono', () => {
    process.env.VIRAL_RADAR_USER_ID = 'user-fundador';
    expect(isRadarOwner('user-cliente')).toBe(false);
  });

  it('env ausente = ninguém é dono', () => {
    delete process.env.VIRAL_RADAR_USER_ID;
    expect(isRadarOwner('user-fundador')).toBe(false);
  });

  it('env vazio/só espaços = ninguém é dono (nem userId vazio)', () => {
    process.env.VIRAL_RADAR_USER_ID = '   ';
    expect(isRadarOwner('')).toBe(false);
    expect(isRadarOwner('   ')).toBe(false);
    process.env.VIRAL_RADAR_USER_ID = '';
    expect(isRadarOwner('')).toBe(false);
  });

  it('userId nulo/indefinido nunca é dono', () => {
    process.env.VIRAL_RADAR_USER_ID = 'user-fundador';
    expect(isRadarOwner(null)).toBe(false);
    expect(isRadarOwner(undefined)).toBe(false);
  });

  it('a mensagem pro não-dono não vaza o env', () => {
    process.env.VIRAL_RADAR_USER_ID = 'user-fundador';
    expect(RADAR_NOT_AVAILABLE_MESSAGE).not.toContain('VIRAL_RADAR_USER_ID');
    expect(RADAR_NOT_AVAILABLE_MESSAGE).not.toContain('user-fundador');
  });
});
