'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { commentDrafts } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { toUserMessage } from '@/lib/action-error';

// ============================================================
// M-182 — PAUTA DE COMENTÁRIOS (server actions do painel /engajar).
//
// Ownership obrigatório em toda ação: o WHERE sempre filtra userId da sessão
// (anti-IDOR — mesmo padrão de radar/actions.ts e dashboard/actions.ts).
//
// REGRA DE PRODUTO: o Postador NUNCA comenta por ninguém. Estas actions
// só mudam o STATUS do rascunho (usado / dispensado) — o ato de comentar
// é 100% manual do fundador na rede.
// ============================================================

/**
 * Marca um rascunho como 'used' (copiado e aplicado pelo fundador).
 * Só transita de 'new' → 'used'; estados finais não retrocedem.
 * Ownership no WHERE (userId da sessão) — IDOR impossível.
 */
export async function markCommentDraftUsed(
  id: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) redirect('/login');
  const userId = session.user.id;

  if (!id || typeof id !== 'string') {
    return { success: false, error: 'Rascunho inválido.' };
  }

  try {
    const updated = await db
      .update(commentDrafts)
      .set({ status: 'used', usedAt: new Date() })
      .where(
        and(
          eq(commentDrafts.id, id),
          eq(commentDrafts.userId, userId),
          // Só avança de 'new'; idempotente se já foi usado.
          eq(commentDrafts.status, 'new'),
        ),
      )
      .returning({ id: commentDrafts.id });

    if (updated.length === 0) {
      // Pode ser que o rascunho não pertença ao usuário, ou já foi usado/dispensado.
      return {
        success: false,
        error: 'Rascunho não encontrado ou já processado.',
      };
    }

    revalidatePath('/engajar');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível marcar o rascunho como usado. Tente de novo.', 'markCommentDraftUsed') };
  }
}

/**
 * Dispensa um rascunho (não vai comentar neste post).
 * Ownership no WHERE — IDOR impossível.
 */
export async function dismissCommentDraft(
  id: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) redirect('/login');
  const userId = session.user.id;

  if (!id || typeof id !== 'string') {
    return { success: false, error: 'Rascunho inválido.' };
  }

  try {
    const updated = await db
      .update(commentDrafts)
      .set({ status: 'dismissed' })
      .where(
        and(
          eq(commentDrafts.id, id),
          eq(commentDrafts.userId, userId),
        ),
      )
      .returning({ id: commentDrafts.id });

    if (updated.length === 0) {
      return {
        success: false,
        error: 'Rascunho não encontrado ou acesso negado.',
      };
    }

    revalidatePath('/engajar');
    return { success: true };
  } catch (err) {
    return { success: false, error: toUserMessage(err, 'Não foi possível descartar o rascunho. Tente de novo.', 'dismissCommentDraft') };
  }
}
