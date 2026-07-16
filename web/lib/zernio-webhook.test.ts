// M-142 — testes do receptor de webhook do Zernio (assinatura HMAC + parse).
import { describe, it, expect } from 'vitest';
import { createHmac } from 'crypto';
import { verifyZernioSignature, parseZernioWebhook } from './zernio-webhook';

const SECRET = 'whsec_teste';
const sign = (body: string) =>
  createHmac('sha256', SECRET).update(body).digest('hex');

describe('verifyZernioSignature (M-142)', () => {
  it('assinatura HMAC-SHA256 correta do body cru → válida', () => {
    const body = '{"id":"evt1","event":"post.published"}';
    expect(verifyZernioSignature(body, sign(body), SECRET)).toBe(true);
  });

  it('assinatura errada, ausente ou de outro body → inválida', () => {
    const body = '{"id":"evt1"}';
    expect(verifyZernioSignature(body, sign('{"id":"outro"}'), SECRET)).toBe(false);
    expect(verifyZernioSignature(body, null, SECRET)).toBe(false);
    expect(verifyZernioSignature(body, 'deadbeef', SECRET)).toBe(false);
  });

  it('tolera header em maiúsculas (normaliza pra hex minúsculo)', () => {
    const body = '{"x":1}';
    expect(
      verifyZernioSignature(body, sign(body).toUpperCase(), SECRET),
    ).toBe(true);
  });
});

describe('parseZernioWebhook (M-142)', () => {
  it('post.tiktok.url_resolved: extrai publicationId (metadata ecoado) + url + id', () => {
    const evt = parseZernioWebhook({
      id: 'evt-9',
      event: 'post.tiktok.url_resolved',
      timestamp: '2026-07-16T13:00:00Z',
      post: { id: 'zp1', status: 'published', metadata: { publicationId: 'pub-42' } },
      platform: {
        name: 'tiktok',
        status: 'published',
        platformPostId: '7345',
        publishedUrl: 'https://www.tiktok.com/@x/video/7345',
      },
      account: { accountId: 'acc1', platform: 'tiktok' },
    })!;
    expect(evt.publicationId).toBe('pub-42');
    expect(evt.platformName).toBe('tiktok');
    expect(evt.platformPostId).toBe('7345');
    expect(evt.publishedUrl).toContain('tiktok.com');
    // review M-142 — timestamp é a âncora de ordem (eventos fora de ordem).
    expect(evt.timestamp).toBe('2026-07-16T13:00:00Z');
  });

  it('post.platform.failed: carrega o erro da rede', () => {
    const evt = parseZernioWebhook({
      id: 'evt-10',
      event: 'post.platform.failed',
      post: { metadata: { publicationId: 'pub-43' } },
      platform: { name: 'tiktok', status: 'failed', error: 'spam_risk' },
    })!;
    expect(evt.platformError).toBe('spam_risk');
    expect(evt.platformStatus).toBe('failed');
  });

  it('sem metadata (post criado fora do motor) → publicationId null (rota ignora)', () => {
    const evt = parseZernioWebhook({
      id: 'evt-11',
      event: 'post.published',
      post: {},
    })!;
    expect(evt.publicationId).toBeNull();
  });

  it('payload fora do contrato → null (nunca lança)', () => {
    expect(parseZernioWebhook(null)).toBeNull();
    expect(parseZernioWebhook('string')).toBeNull();
    expect(parseZernioWebhook({ sem: 'id' })).toBeNull();
  });
});
