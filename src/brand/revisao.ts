/**
 * revisao — P-0009, o PORTÃO DO REVISOR (decisão do dono de 06/12/2026:
 * qualidade antes de volume). Vale para todo post do produtor (Threads
 * texto e carrossel):
 *
 *   1. o produtor gera o post com antecedência (madrugada do dia da vaga) e
 *      grava com `status = 'pending'` e `revisao = 'aguardando'`: não publica;
 *   2. o Revisor (o Arquiteto, na rodada) aprova ou devolve, pelo script
 *      `scripts/p0009-revisao-marcar.mjs`: aprovado vira `status = 'approved'`,
 *      com `revisao_por` e `revisao_em`; devolvido fica parado, com o motivo;
 *   3. o publish-approved só reserva post do produtor com `revisao = 'aprovado'`
 *      (a 2ª trava, no próprio publicador);
 *   4. post não liberado até a hora da vaga expira com o motivo, e a vaga fica
 *      `falhou`. Nunca publica sem revisão.
 *
 * As decisões são PURAS (testáveis); a condição do Drizzle mora aqui para o
 * publicador e a guarda usarem a mesma régua.
 */
import { and, eq, isNull, ne, or, type SQL } from "drizzle-orm";
import { publications } from "../db/schema.js";

export type EstadoRevisao = "aguardando" | "aprovado" | "devolvido" | "expirado";
export const ESTADOS_REVISAO: readonly EstadoRevisao[] = ["aguardando", "aprovado", "devolvido", "expirado"];

/** O que o produtor grava ao montar um post que vai ao portão. */
export const GRAVACAO_EM_ESPERA = { status: "pending" as const, revisao: "aguardando" as const };

/** O post pode ser publicado? Fora do produtor, o portão não se aplica. PURO. */
export function podePublicar(pub: { origem?: string | null; revisao?: string | null }): boolean {
  if (pub.origem !== "produtor") return true;
  return pub.revisao === "aprovado";
}

/** A condição do portão no publicador (o mesmo `podePublicar`, em SQL). */
export function condicaoDoPortao(): SQL {
  return or(isNull(publications.origem), ne(publications.origem, "produtor"), eq(publications.revisao, "aprovado"))!;
}

/** Os posts do produtor que esperam o Revisor (para a leitura e a guarda). */
export function condicaoEmEspera(): SQL {
  return and(eq(publications.origem, "produtor"), eq(publications.revisao, "aguardando"))!;
}

export interface PostEmEspera {
  id: string;
  revisao: string | null;
  scheduledFor: Date | null;
  status: string;
}

/**
 * Quais posts expiram agora: do produtor, ainda `aguardando` (ou `devolvido`),
 * com a hora da vaga já passada. PURO.
 */
export function aExpirar(posts: readonly PostEmEspera[], agora: Date): string[] {
  return posts
    .filter(
      (p) =>
        (p.revisao === "aguardando" || p.revisao === "devolvido") &&
        p.status === "pending" &&
        p.scheduledFor !== null &&
        p.scheduledFor.getTime() <= agora.getTime()
    )
    .map((p) => p.id);
}

export type DecisaoRevisor =
  | { acao: "aprovar"; por: string }
  | { acao: "devolver"; por: string; motivo: string };

/**
 * A mudança que o script de marcação grava. Recusa: decisão sem quem, devolução
 * sem motivo, post fora do portão, post que já não espera, e aprovação depois
 * da hora da vaga (expira: nunca publica atrasado sem a vaga). PURO.
 */
export function aplicarDecisao(
  post: { origem: string | null; revisao: string | null; status: string; scheduledFor: Date | null },
  decisao: DecisaoRevisor,
  agora: Date
): { ok: true; set: Record<string, unknown> } | { ok: false; motivo: string } {
  if (!decisao.por.trim()) return { ok: false, motivo: "falta quem decidiu" };
  if (post.origem !== "produtor") return { ok: false, motivo: "o post não é do produtor (fora do portão)" };
  if (post.revisao !== "aguardando" && post.revisao !== "devolvido") {
    return { ok: false, motivo: `o post não espera revisão (revisao = ${post.revisao ?? "nula"})` };
  }
  if (post.status !== "pending") return { ok: false, motivo: `o post não está em espera (status = ${post.status})` };
  if (decisao.acao === "devolver") {
    if (!decisao.motivo.trim()) return { ok: false, motivo: "devolução sem motivo" };
    return { ok: true, set: { revisao: "devolvido", revisaoPor: decisao.por, revisaoEm: agora, revisaoMotivo: decisao.motivo } };
  }
  if (post.scheduledFor && post.scheduledFor.getTime() <= agora.getTime()) {
    return { ok: false, motivo: "a hora da vaga já passou: o post expira, não sai atrasado" };
  }
  return { ok: true, set: { revisao: "aprovado", revisaoPor: decisao.por, revisaoEm: agora, revisaoMotivo: null, status: "approved" } };
}
