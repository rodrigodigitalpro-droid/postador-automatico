// ============================================================
// FONTE DE VERDADE DOS PLANOS (Fase 11 — billing)
// Centraliza limites, formatos permitidos e preços.
// Antes estava hardcoded em dashboard/page.tsx e actions.ts.
// ============================================================

export type Plan = 'trial' | 'starter' | 'pro' | 'agency';

export type ContentFormat = 'image' | 'carousel' | 'reel';

export interface PlanConfig {
  /** Nome legível para exibição. */
  label: string;
  /** Número máximo de contas sociais conectadas. */
  maxAccounts: number;
  /** Formatos de conteúdo liberados neste plano. */
  allowedFormats: ContentFormat[];
  /** Regenerações por mês (Number.POSITIVE_INFINITY = ilimitado). */
  regenerationsPerMonth: number;
  /** Preço mensal em centavos de BRL. */
  priceMonthly: number;
  /**
   * ID do price recorrente no Stripe (lido de env var).
   * Pode ser undefined em build/dev sem chaves — não falhar no carregamento.
   */
  stripePriceId: string | undefined;
}

export const PLANS: Record<Plan, PlanConfig> = {
  trial: {
    // M-109 #escada-de-formatos — o teste grátis de 7 dias PROVA o produto
    // inteiro: imagem + carrossel + reel liberados. PORQUÊ: a escada por plano
    // (Starter→imagem, Pro→+carrossel, Agency→+reel) vale para quem JÁ ASSINOU;
    // durante o trial o cliente experimenta tudo pra decidir com conhecimento de
    // causa. Justiça (M-109): quem paga Agency recebe a exclusiva; quem testa vê
    // tudo. A promessa da LP passa a bater com o que o motor gera.
    label: 'Trial',
    maxAccounts: 2,
    allowedFormats: ['image', 'carousel', 'reel'],
    regenerationsPerMonth: 3,
    priceMonthly: 0,
    stripePriceId: undefined,
  },
  starter: {
    label: 'Starter',
    maxAccounts: 2,
    allowedFormats: ['image'],
    regenerationsPerMonth: 3,
    priceMonthly: 9700,
    stripePriceId: process.env.STRIPE_PRICE_STARTER,
  },
  pro: {
    label: 'Pro',
    maxAccounts: 5,
    allowedFormats: ['image', 'carousel'],
    regenerationsPerMonth: 10,
    priceMonthly: 19700,
    stripePriceId: process.env.STRIPE_PRICE_PRO,
  },
  agency: {
    label: 'Agency',
    maxAccounts: 15,
    allowedFormats: ['image', 'carousel', 'reel'],
    regenerationsPerMonth: Number.POSITIVE_INFINITY,
    priceMonthly: 39700,
    stripePriceId: process.env.STRIPE_PRICE_AGENCY,
  },
};

/** Tipo dos planos compráveis (todos exceto trial). */
export type PurchasablePlan = Exclude<Plan, 'trial'>;

/** Planos que aparecem na página de checkout (trial não é comprável). */
export const PURCHASABLE_PLANS: PurchasablePlan[] = ['starter', 'pro', 'agency'];

/** Dias de duração do trial gratuito (sem cartão). */
export const TRIAL_DURATION_DAYS = 7;

/**
 * Coerção defensiva: garante que um valor de plano vindo do banco seja
 * um Plan válido; cai para 'trial' caso contrário.
 */
export function toPlan(value: string | null | undefined): Plan {
  return value === 'starter' || value === 'pro' || value === 'agency' || value === 'trial'
    ? value
    : 'trial';
}

/** Retorna true se o plano libera o formato de conteúdo informado. */
export function canUseFormat(plan: Plan, format: ContentFormat): boolean {
  return PLANS[plan].allowedFormats.includes(format);
}

/**
 * Retorna true se o plano permite adicionar mais uma conta social,
 * dado o número atual de contas conectadas.
 */
export function canAddAccount(plan: Plan, currentCount: number): boolean {
  return currentCount < PLANS[plan].maxAccounts;
}

/** Limite de regenerações por mês do plano (Infinity = ilimitado). */
export function regenerationLimit(plan: Plan): number {
  return PLANS[plan].regenerationsPerMonth;
}

/** Formata centavos de BRL como "R$ 97" / "R$ 197" (sem centavos quando inteiro). */
export function formatPriceBRL(cents: number): string {
  const reais = cents / 100;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: Number.isInteger(reais) ? 0 : 2,
  }).format(reais);
}
