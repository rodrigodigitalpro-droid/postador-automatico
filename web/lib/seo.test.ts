// W-54 — testes do SEO técnico puro (origem do site + JSON-LD da landing).
import { describe, it, expect } from 'vitest';
import { buildLandingJsonLd, siteUrl } from './seo';
import { PLANS, PURCHASABLE_PLANS } from './plans';

describe('siteUrl (W-54)', () => {
  it('usa NEXT_PUBLIC_APP_URL sem barra final nem caminho', () => {
    expect(siteUrl('https://app.exemplo.com/', undefined)).toBe('https://app.exemplo.com');
    expect(siteUrl(' https://app.exemplo.com/x ', undefined)).toBe('https://app.exemplo.com');
  });

  it('cai para a URL de produção da Vercel (sem protocolo) e depois localhost', () => {
    expect(siteUrl(undefined, 'postador.vercel.app')).toBe('https://postador.vercel.app');
    expect(siteUrl('', '')).toBe('http://localhost:3000');
  });

  it('valor inválido nunca vira metadataBase', () => {
    expect(siteUrl('nao é url', undefined)).toBe('http://localhost:3000');
    expect(siteUrl('javascript:alert(1)', 'postador.vercel.app')).toBe(
      'https://postador.vercel.app',
    );
  });
});

describe('buildLandingJsonLd (W-54)', () => {
  const ld = buildLandingJsonLd('https://app.exemplo.com/');
  const [org, app] = ld['@graph'];

  it('monta Organization + SoftwareApplication ligados por @id', () => {
    expect(ld['@context']).toBe('https://schema.org');
    expect(org['@type']).toBe('Organization');
    expect(org.url).toBe('https://app.exemplo.com');
    expect(app['@type']).toBe('SoftwareApplication');
    expect(app.publisher).toEqual({ '@id': org['@id'] });
  });

  it('ofertas derivam de PLANS (trial grátis + planos compráveis em BRL)', () => {
    const offers = (app as { offers: Array<Record<string, string>> }).offers;
    expect(offers).toHaveLength(PURCHASABLE_PLANS.length + 1);
    expect(offers[0].price).toBe('0.00');
    PURCHASABLE_PLANS.forEach((plan, i) => {
      const offer = offers[i + 1];
      expect(offer.priceCurrency).toBe('BRL');
      expect(offer.price).toBe((PLANS[plan].priceMonthly / 100).toFixed(2));
      expect(offer.name).toContain(PLANS[plan].label);
    });
  });

  it('não declara avaliações (sem prova social inventada)', () => {
    const json = JSON.stringify(ld);
    expect(json).not.toContain('aggregateRating');
    expect(json).not.toContain('review');
  });
});
