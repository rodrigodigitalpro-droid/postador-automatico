/**
 * dm-desligar — P-0008/T-05, passo 5: o lado do BANCO da chave do
 * comentário→DM (RB91, RB83). As decisões ficam em dm-guard.ts (puro).
 *
 *   - desligarComentarioDm: comment_dm_enabled = false, desligado_em e
 *     desligado_motivo no bloco social_selling, linha em system_alerts, no
 *     mesmo ciclo. Idempotente: com a chave já desligada não faz nada (nem
 *     alerta de novo). O robô NUNCA põe true.
 *   - gravarRegistroCommentDm: grava registros do robô no bloco
 *     (app_review_aprovada_em, papeis_lidos_em, entrega_confirmada_em...) sem
 *     perder as outras chaves.
 *   - tentativasDmDoDia: as DMs tentadas hoje (UTC) nos posts da conta, para
 *     o limiar da RB91.
 */
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { dmReplies, publications, socialAccounts } from "../db/schema.js";
import { registraAlerta } from "../notifications/alert-log.js";
import { comRegistroCommentDm } from "./social-selling-config.js";
import type { TentativaDoDia } from "./dm-guard.js";

export async function gravarRegistroCommentDm(
  accountId: string,
  registros: Record<string, unknown>
): Promise<void> {
  const [conta] = await db
    .select({ ss: socialAccounts.socialSelling })
    .from(socialAccounts)
    .where(eq(socialAccounts.id, accountId))
    .limit(1);
  if (!conta || !conta.ss) return; // sem o bloco: comportamento de hoje, nada a gravar
  await db
    .update(socialAccounts)
    .set({ socialSelling: comRegistroCommentDm(conta.ss, registros) })
    .where(eq(socialAccounts.id, accountId));
}

/** Devolve true quando desligou agora (a chave estava ligada). */
export async function desligarComentarioDm(input: {
  accountId: string;
  userId: string;
  motivo: string;
  agora?: Date;
}): Promise<boolean> {
  const agora = (input.agora ?? new Date()).toISOString();
  const [conta] = await db
    .select({ ss: socialAccounts.socialSelling, ligado: socialAccounts.commentDmEnabled })
    .from(socialAccounts)
    .where(eq(socialAccounts.id, input.accountId))
    .limit(1);
  if (!conta || !conta.ligado) return false;
  const rows = await db
    .update(socialAccounts)
    .set({
      commentDmEnabled: false,
      socialSelling: conta.ss
        ? comRegistroCommentDm(conta.ss, { desligado_em: agora, desligado_motivo: input.motivo })
        : conta.ss,
    })
    .where(and(eq(socialAccounts.id, input.accountId), eq(socialAccounts.commentDmEnabled, true)))
    .returning({ id: socialAccounts.id });
  if (rows.length === 0) return false;
  await registraAlerta({
    source: "social-selling",
    severity: "warn",
    userId: input.userId,
    subject: `Comentário→DM desligado pelo robô: ${input.motivo}`,
    html: `<p>O robô desligou o comentário→DM desta conta no mesmo ciclo (RB91).</p><p>Motivo: ${input.motivo}</p><p>Ligar de novo é decisão sua, no painel.</p>`,
  });
  return true;
}

export async function tentativasDmDoDia(accountId: string, agora = new Date()): Promise<TentativaDoDia[]> {
  const inicioDoDia = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate()));
  const pubs = await db
    .select({ id: publications.id })
    .from(publications)
    .where(eq(publications.socialAccountId, accountId));
  if (pubs.length === 0) return [];
  const rows = await db
    .select({ status: dmReplies.status, metaCode: dmReplies.metaCode, metaSubcode: dmReplies.metaSubcode })
    .from(dmReplies)
    .where(
      and(
        inArray(dmReplies.publicationId, pubs.map((p) => p.id)),
        gte(dmReplies.sentAt, inicioDoDia)
      )
    )
    .orderBy(asc(dmReplies.sentAt));
  return rows;
}
