/**
 * dm-dispatch — P-0008/T-04, passo 3: o conserto da gravação do
 * comentário→DM (Playbook de @inteligenciafelix §8.17.1, RB89). Vale para
 * TODAS as contas (é conserto de defeito, não regra da marca).
 *
 * Funções PURAS ou com dependências injetadas, para testar sem banco nem Meta.
 */
import { matchesKeyword } from "./comment-dm.js";

/**
 * D1 — comentário com QUALQUER linha em dm_replies (enviando, sent, failed,
 * incerto) nunca volta ao envio. Antes o filtro olhava só `sent`: o comentário
 * que falhou voltava a cada 15 min, a 2ª gravação batia no `comment_id` único
 * e derrubava o resto da conta no ciclo.
 */
export function semLinhaGravada<T extends { id: string }>(
  comentarios: readonly T[],
  idsComLinha: Iterable<string>
): T[] {
  const gravados = new Set(idsComLinha);
  return comentarios.filter((c) => !gravados.has(c.id));
}

// ── D2 + D9 — reservar ANTES de enviar ────────────────────────────────────

/** Gravação da dm_replies que o atendimento precisa (o cron injeta o Drizzle). */
export interface DmStore {
  /**
   * D2 — grava a linha `enviando` com `onConflictDoNothing` no `comment_id` e
   * devolve o id criado; null = outro ciclo já pegou este comentário.
   */
  reservar(r: {
    commentId: string;
    publicationId: string;
    userId: string;
    commentUsername: string | null;
  }): Promise<string | null>;
  /** D2 — o resultado ATUALIZA a linha da reserva (nunca insere outra). */
  concluir(id: string, campos: ConclusaoDm): Promise<void>;
  /**
   * Apaga a reserva quando a Meta RECUSOU com código conhecido e a DM
   * comprovadamente não saiu (rate-limit): o comentário volta no próximo ciclo.
   */
  liberar(id: string): Promise<void>;
}

export interface ConclusaoDm {
  status: "sent" | "failed";
  messageId?: string | null;
  recipientIgsid?: string | null;
  failReason?: string | null;
  metaCode?: number | null;
  metaSubcode?: number | null;
}

export type ResultadoDm =
  /** a reserva não voltou: outro ciclo já pegou o comentário; nada foi enviado */
  | { tipo: "ja_reservado" }
  /** a DM saiu; `gravado = false` → a linha ficou `enviando` (D9) */
  | { tipo: "enviado"; messageId: string | null; recipientId: string | null; gravado: boolean }
  /** falha de envio; a linha virou `failed` (ou ficou `enviando` se a gravação falhou) */
  | { tipo: "falhou"; metaCode: number | null; metaSubcode: number | null; gravado: boolean }
  /** erro de permissão no envio: a linha vira `failed` (D3) e o cron pula a conta */
  | { tipo: "permissao"; metaCode: number; metaSubcode: number | null; gravado: boolean }
  /** rate-limit: a reserva foi apagada e o cron encerra o ciclo */
  | { tipo: "rate_limit"; metaCode: number };

export interface Classificador {
  codigo(err: unknown): number | undefined;
  subcodigo(err: unknown): number | undefined;
  ehRateLimit(code: number): boolean;
  ehPermissao(code: number): boolean;
}

const motivo = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).slice(0, 500);

/**
 * Atende UM comentário: reserva → envia → atualiza a reserva.
 *   - só chama a Meta se a reserva voltou (D2);
 *   - sucesso → `sent` com os dois ids (D4); se essa atualização falhar, a
 *     linha fica `enviando` e o comentário NUNCA é reenviado (D9);
 *   - falha → `failed` com código e subcódigo (D5), atualizando a reserva;
 *   - erro de permissão → `failed` com o código (D3) e o cron pula a conta;
 *   - rate-limit → apaga a reserva (a Meta recusou; nada saiu).
 * Nunca lança por erro de gravação depois do envio.
 */
export async function atenderComReserva(
  dados: {
    commentId: string;
    publicationId: string;
    userId: string;
    commentUsername: string | null;
  },
  store: DmStore,
  enviar: () => Promise<{ messageId: string | null; recipientId: string | null }>,
  classificar: Classificador,
  log: (msg: string, extra?: Record<string, unknown>) => void = () => {}
): Promise<ResultadoDm> {
  const reserva = await store.reservar(dados);
  if (!reserva) return { tipo: "ja_reservado" };

  let enviado: { messageId: string | null; recipientId: string | null };
  try {
    enviado = await enviar();
  } catch (err) {
    const code = classificar.codigo(err);
    const sub = classificar.subcodigo(err) ?? null;
    if (code !== undefined && classificar.ehRateLimit(code)) {
      try {
        await store.liberar(reserva);
      } catch (e) {
        log("dm: reserva não apagada no rate-limit (fica enviando; vira incerto)", {
          commentId: dados.commentId,
          error: motivo(e),
        });
      }
      return { tipo: "rate_limit", metaCode: code };
    }
    if (code !== undefined && classificar.ehPermissao(code)) {
      // D3 — erro de permissão NO ENVIO também grava 'failed' com o código e o
      // subcódigo, antes de o cron pular a conta: o comentário não volta a
      // cada ciclo e a regra de desligar sozinho (RB91, passo 5) enxerga o erro.
      let gravado = true;
      try {
        await store.concluir(reserva, {
          status: "failed",
          failReason: motivo(err),
          metaCode: code,
          metaSubcode: sub,
        });
      } catch (e) {
        gravado = false;
        log("dm: erro de permissão não gravado (a linha fica enviando; nunca reenvia)", {
          commentId: dados.commentId,
          error: motivo(e),
        });
      }
      return { tipo: "permissao", metaCode: code, metaSubcode: sub, gravado };
    }
    let gravado = true;
    try {
      await store.concluir(reserva, {
        status: "failed",
        failReason: motivo(err),
        metaCode: code ?? null,
        metaSubcode: sub,
      });
    } catch (e) {
      gravado = false;
      log("dm: falha não gravada (a linha fica enviando; nunca reenvia)", {
        commentId: dados.commentId,
        error: motivo(e),
      });
    }
    return { tipo: "falhou", metaCode: code ?? null, metaSubcode: sub, gravado };
  }

  let gravado = true;
  try {
    await store.concluir(reserva, {
      status: "sent",
      messageId: enviado.messageId,
      recipientIgsid: enviado.recipientId,
    });
  } catch (e) {
    gravado = false;
    log("dm: DM enviada mas a gravação do sent falhou (a linha fica enviando; nunca reenvia)", {
      commentId: dados.commentId,
      error: motivo(e),
    });
  }
  return { tipo: "enviado", messageId: enviado.messageId, recipientId: enviado.recipientId, gravado };
}

/** D9 — reserva `enviando` mais velha que isto vira `incerto` (ciclo :00). */
export const RESERVA_INCERTA_APOS_MS = 60 * 60 * 1000;

/** D9 — a hora de corte: reservas com `sent_at` antes dela viram `incerto`. */
export function corteDaReservaIncerta(agora: Date): Date {
  return new Date(agora.getTime() - RESERVA_INCERTA_APOS_MS);
}

/**
 * D6 — o teto de DMs por execução (10 por conta) conta TENTATIVAS, não só
 * sucessos: enviada e falha somam; reserva que não voltou não chamou a Meta,
 * e permissão/rate-limit encerram a conta ou o ciclo.
 */
export function contaNoTeto(r: ResultadoDm): boolean {
  return r.tipo === "enviado" || r.tipo === "falhou";
}

// ── D10 — resposta pública dupla ──────────────────────────────────────────


/**
 * D10 — o `reply-comments` roda dentro do `comment-dm` e não olhava a
 * dm_replies nem a dm_keyword: quem comentava a palavra recebia a resposta
 * do comment-dm E outra do reply-comments. Tira da resposta pública (sem
 * gravar nada) o comentário que casa a `dm_keyword` do post ou que já tem
 * linha em dm_replies. Roda ANTES da classificação/geração da resposta.
 */
export function semComentarioDoFunilDm<T extends { id: string; text: string | null | undefined }>(
  comentarios: readonly T[],
  dmKeyword: string | null | undefined,
  idsComLinhaDm: Iterable<string>
): T[] {
  const doFunil = new Set(idsComLinhaDm);
  return comentarios.filter(
    (c) => !doFunil.has(c.id) && !(dmKeyword && matchesKeyword(c.text, dmKeyword))
  );
}
