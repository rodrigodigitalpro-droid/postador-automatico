// ============================================================
// W-54 — SEO técnico da landing: base de URL e JSON-LD PUROS.
//
// O layout (metadataBase/canonical), robots.ts, sitemap.ts e o JSON-LD da LP
// leem daqui. Tudo injetável (env cru e planos como argumento) para o teste
// em lib/seo.test.ts não depender de process.env nem do Next.
//
// HONESTIDADE (D1/M-108): sem aggregateRating/review — o produto não tem
// avaliações reais públicas, e nota inventada em schema é prova falsa.
// ============================================================

import {
  PLANS,
  PURCHASABLE_PLANS,
  TRIAL_DURATION_DAYS,
  formatPriceBRL,
  type PlanConfig,
  type PurchasablePlan,
} from '@/lib/plans';

export const SITE_NAME = 'Postador Automático';

export const SITE_DESCRIPTION =
  'Um estrategista com IA que estuda sua marca, pesquisa o que está em alta agora e transforma isso em conteúdo pronto e publicado no Instagram, Threads e YouTube Shorts. Da estratégia ao post publicado — você decide o quanto quer participar.';

const LOCAL_FALLBACK = 'http://localhost:3000';

/** Normaliza uma origem http(s); devolve null se o valor não for URL válida. */
function toOrigin(raw: string | undefined | null, assumeHttps = false): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const withProtocol = /^https?:\/\//i.test(value)
    ? value
    : assumeHttps
      ? `https://${value}`
      : null;
  if (!withProtocol) return null;
  try {
    const url = new URL(withProtocol);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * W-54 — origem pública do site (sem barra final), usada em metadataBase,
 * canonical, sitemap e JSON-LD. Ordem: NEXT_PUBLIC_APP_URL (inventário do
 * DEPLOY.md) → VERCEL_PROJECT_PRODUCTION_URL (variável de sistema da Vercel,
 * sem protocolo) → localhost. Valor inválido nunca derruba o build: cai para o
 * próximo da fila (new URL() lançaria no metadataBase).
 */
export function siteUrl(
  appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
  vercelProductionUrl: string | undefined = process.env.VERCEL_PROJECT_PRODUCTION_URL,
): string {
  return toOrigin(appUrl) ?? toOrigin(vercelProductionUrl, true) ?? LOCAL_FALLBACK;
}

/** Preço em reais no formato do schema.org ("97.00"), a partir de centavos. */
function schemaPrice(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * W-54 — JSON-LD da landing: Organization + SoftwareApplication num @graph,
 * com as ofertas derivadas de PLANS (fonte de verdade dos preços). O trial
 * entra como oferta de preço zero. PURA: planos injetáveis para teste.
 */
export function buildLandingJsonLd(
  baseUrl: string,
  plans: Record<PurchasablePlan | 'trial', PlanConfig> = PLANS,
  purchasable: readonly PurchasablePlan[] = PURCHASABLE_PLANS,
) {
  const url = baseUrl.replace(/\/+$/, '');
  const orgId = `${url}/#organization`;

  const offers = [
    {
      '@type': 'Offer',
      name: `Teste grátis de ${TRIAL_DURATION_DAYS} dias`,
      price: schemaPrice(plans.trial.priceMonthly),
      priceCurrency: 'BRL',
      description: `${TRIAL_DURATION_DAYS} dias sem cartão.`,
      url: `${url}/register`,
    },
    ...purchasable.map((plan) => ({
      '@type': 'Offer',
      name: `Plano ${plans[plan].label}`,
      price: schemaPrice(plans[plan].priceMonthly),
      priceCurrency: 'BRL',
      description: `${formatPriceBRL(plans[plan].priceMonthly)} por mês.`,
      url: `${url}/register`,
    })),
  ];

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': orgId,
        name: SITE_NAME,
        url,
        logo: `${url}/icons/icon-512.png`,
      },
      {
        '@type': 'SoftwareApplication',
        name: SITE_NAME,
        url,
        description: SITE_DESCRIPTION,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        inLanguage: 'pt-BR',
        publisher: { '@id': orgId },
        offers,
      },
    ],
  };
}
