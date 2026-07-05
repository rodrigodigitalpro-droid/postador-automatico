// web/lib/credit-accounting.ts
// M-108 #A4 — Contabilidade de créditos do Roteirista movida para um módulo
// NORMAL (sem 'use server'). Motivo/constraint: quando getCreditAccounting vivia
// no actions.ts ('use server'), o Next.js a expunha como um ENDPOINT público
// chamável por userId arbitrário (sem checagem de sessão) — vazamento de dados
// de outra conta. Aqui vira função de biblioteca comum, importável pelos Server
// Components e pelas server actions, sem virar rota. A checagem de sessão fica
// por conta de quem chama (as actions já autenticam antes de invocar).
//
// startOfCurrentMonth também mora aqui (é usado por vários pontos do actions.ts
// e pela contabilidade) — importado de volta lá em vez de duplicado.

import { db } from '@/lib/db';
import { videoScripts } from '@/db/schema';
import { eq, and, gte, sql } from 'drizzle-orm';
import { DEFAULT_MONTHLY_CREDIT_BUDGET, DEFAULT_VIDEOS_PER_MONTH } from '@/lib/credits';

/**
 * Retorna o início do mês atual (meia-noite do dia 1) em UTC.
 */
export function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export type CreditAccounting = {
  monthlyBudget: number;
  videosPerMonth: number;
  /**
   * Σ creditsEstimated dos roteiros do mês civil que foram MARCADOS COMO USADOS
   * (used = true). Roteiros gerados-e-não-usados NÃO descontam o orçamento.
   */
  spent: number;
  /** monthlyBudget − spent (nunca negativo). */
  remaining: number;
  /** Total de roteiros GERADOS no mês civil (usados ou não) — exibição. */
  generatedThisMonth: number;
  /** Quantos roteiros foram MARCADOS COMO USADOS no mês civil. */
  usedThisMonth: number;
  /**
   * Mantido por compat. retroativa com chamadas existentes: igual a
   * generatedThisMonth (total gerado no mês).
   * @deprecated use generatedThisMonth / usedThisMonth.
   */
  scriptsThisMonth: number;
};

/**
 * Contabilidade de créditos do mês civil atual para uma conta (contador
 * "esperto", Roteirista v2): o orçamento é descontado SOMENTE pelos roteiros
 * marcados como USADOS (used = true).
 *   spent     = Σ(creditsEstimated) dos roteiros do mês com used = true
 *   remaining = monthlyCreditBudget − spent
 * generatedThisMonth (total) e usedThisMonth ficam separados para exibição.
 */
export async function getCreditAccounting(
  userId: string,
  account: { monthlyCreditBudget: number | null; videosPerMonth: number | null },
): Promise<CreditAccounting> {
  const monthlyBudget = account.monthlyCreditBudget ?? DEFAULT_MONTHLY_CREDIT_BUDGET;
  const videosPerMonth = account.videosPerMonth ?? DEFAULT_VIDEOS_PER_MONTH;
  const monthStart = startOfCurrentMonth();

  const [agg] = await db
    .select({
      // spent só conta os USADOS; generatedCount é o total gerado no mês.
      spent: sql<number>`COALESCE(SUM(CASE WHEN ${videoScripts.used} THEN ${videoScripts.creditsEstimated} ELSE 0 END), 0)`,
      usedCount: sql<number>`COALESCE(SUM(CASE WHEN ${videoScripts.used} THEN 1 ELSE 0 END), 0)`,
      generatedCount: sql<number>`COUNT(*)`,
    })
    .from(videoScripts)
    .where(and(eq(videoScripts.userId, userId), gte(videoScripts.createdAt, monthStart)));

  const spent = Number(agg?.spent ?? 0);
  const usedThisMonth = Number(agg?.usedCount ?? 0);
  const generatedThisMonth = Number(agg?.generatedCount ?? 0);

  return {
    monthlyBudget,
    videosPerMonth,
    spent,
    remaining: Math.max(0, monthlyBudget - spent),
    generatedThisMonth,
    usedThisMonth,
    scriptsThisMonth: generatedThisMonth,
  };
}
