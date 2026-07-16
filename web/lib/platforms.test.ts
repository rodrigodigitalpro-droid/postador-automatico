// M-142 — testes do gating de redes via Zernio no web (cross-tenant scoping).
import { describe, it, expect } from 'vitest';
import { zernioPlatformsFromEnv, zernioPlatformsForUser } from './platforms';

describe('zernioPlatformsFromEnv (M-142)', () => {
  it('parseia a allowlist tiktok/linkedin do env', () => {
    expect(zernioPlatformsFromEnv('tiktok,linkedin')).toEqual([
      'tiktok',
      'linkedin',
    ]);
    expect(zernioPlatformsFromEnv(' TikTok ')).toEqual(['tiktok']);
  });

  it('ignora redes fora da allowlist (nunca IG/Threads/YouTube via Zernio)', () => {
    expect(zernioPlatformsFromEnv('instagram,tiktok,youtube')).toEqual([
      'tiktok',
    ]);
    expect(zernioPlatformsFromEnv('')).toEqual([]);
    expect(zernioPlatformsFromEnv(undefined)).toEqual([]);
  });
});

describe('zernioPlatformsForUser (M-142 — cross-tenant)', () => {
  const OWNER = 'user-dono';

  it('só o DONO (ZERNIO_USER_ID) enxerga as redes do Zernio', () => {
    expect(zernioPlatformsForUser(OWNER, 'tiktok', OWNER)).toEqual(['tiktok']);
    // outro usuário do SaaS → nenhuma (fail-closed)
    expect(zernioPlatformsForUser('outro', 'tiktok', OWNER)).toEqual([]);
    expect(zernioPlatformsForUser(null, 'tiktok', OWNER)).toEqual([]);
  });

  it('sem ZERNIO_USER_ID → ninguém', () => {
    expect(zernioPlatformsForUser(OWNER, 'tiktok', undefined)).toEqual([]);
    expect(zernioPlatformsForUser(OWNER, 'tiktok', '')).toEqual([]);
  });
});
