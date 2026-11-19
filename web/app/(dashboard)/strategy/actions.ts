'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { brandStrategies } from '@/db/schema';
import { eq } from 'drizzle-orm';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { toUserMessage } from '@/lib/action-error';
import { getUserAccess, PAYWALL_MESSAGE } from '@/lib/access';
import {
  synthesizeStrategy,
  briefingSchema,
  strategySchema,
  type Briefing,
} from '@/lib/strategy-synth';

// ============================================================
// HELPERS
// ============================================================

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  return session.user.id;
}

async function getOwnedStrategy(userId: string) {
  const [row] = await db
    .select()
    .from(brandStrategies)
    .where(eq(brandStrategies.userId, userId))
    .limit(1);
  return row ?? null;
}

// ============================================================
// ACTION 1: saveBriefing — upsert do briefing (status 'draft')
// ============================================================

export type SaveBriefingResult =
  | { success: true }
  | { success: false; error: string };

export async function saveBriefing(rawData: unknown): Promise<SaveBriefingResult> {
  const userId = await requireUserId();

  const parsed = briefingSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Respostas do briefing inválidas.' };
  }

  const briefingJson = JSON.stringify(parsed.data);

  try {
    await db
      .insert(brandStrategies)
      .values({
        id: crypto.randomUUID(),
        userId,
        briefing: briefingJson,
        status: 'draft',
      })
      .onConflictDoUpdate({
        target: brandStrategies.userId,
        set: { briefing: briefingJson, updatedAt: new Date() },
      });

    revalidatePath('/strategy');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Erro ao salvar o briefing.', 'saveBriefing') };
  }
}

// ============================================================
// ACTION 2: generateStrategy — sintetiza a estratégia via IA
// ============================================================

export type GenerateStrategyResult =
  | { success: true }
  | { success: false; error: string };

export async function generateStrategy(): Promise<GenerateStrategyResult> {
  const userId = await requireUserId();

  try {
    // W-46 — PAYWALL (a síntese chama o Gemini, custo real por chamada). Mesmo
    // padrão do radar/actions.ts. saveBriefing/updateStrategy seguem livres
    // (só gravam no banco, sem custo de IA).
    const { entitled } = await getUserAccess(userId);
    if (!entitled) {
      return { success: false, error: PAYWALL_MESSAGE };
    }

    const existing = await getOwnedStrategy(userId);
    if (!existing?.briefing) {
      return { success: false, error: 'Preencha e salve o briefing antes de gerar a estratégia.' };
    }

    let briefing: Briefing;
    try {
      briefing = briefingSchema.parse(JSON.parse(existing.briefing));
    } catch {
      return { success: false, error: 'O briefing salvo está corrompido. Refaça o briefing.' };
    }

    const strategy = await synthesizeStrategy(briefing);

    await db
      .update(brandStrategies)
      .set({ strategy: JSON.stringify(strategy), updatedAt: new Date() })
      .where(eq(brandStrategies.userId, userId));

    revalidatePath('/strategy');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Erro ao gerar a estratégia.', 'generateStrategy') };
  }
}

// ============================================================
// ACTION 3: updateStrategy — edição manual da estratégia
// ============================================================

export type UpdateStrategyResult =
  | { success: true }
  | { success: false; error: string };

export async function updateStrategy(rawStrategy: unknown): Promise<UpdateStrategyResult> {
  const userId = await requireUserId();

  const parsed = strategySchema.safeParse(rawStrategy);
  if (!parsed.success) {
    return { success: false, error: 'A estratégia editada está inválida ou incompleta.' };
  }

  try {
    const existing = await getOwnedStrategy(userId);
    if (!existing) {
      return { success: false, error: 'Nenhuma estratégia encontrada para atualizar.' };
    }

    await db
      .update(brandStrategies)
      .set({ strategy: JSON.stringify(parsed.data), updatedAt: new Date() })
      .where(eq(brandStrategies.userId, userId));

    revalidatePath('/strategy');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Erro ao salvar a estratégia.', 'updateStrategy') };
  }
}

// ============================================================
// ACTION 4: activateStrategy — status 'active'
// ============================================================

export type ActivateStrategyResult =
  | { success: true }
  | { success: false; error: string };

export async function activateStrategy(): Promise<ActivateStrategyResult> {
  const userId = await requireUserId();

  try {
    const existing = await getOwnedStrategy(userId);
    if (!existing?.strategy) {
      return { success: false, error: 'Gere a estratégia antes de ativá-la.' };
    }

    await db
      .update(brandStrategies)
      .set({ status: 'active', updatedAt: new Date() })
      .where(eq(brandStrategies.userId, userId));

    revalidatePath('/strategy');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Erro ao ativar a estratégia.', 'activateStrategy') };
  }
}
