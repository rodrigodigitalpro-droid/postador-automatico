// src/orchestration/enqueue-telemetry.ts
//
// M-192 — TELEMETRIA DO ENQUEUE.
//
// PROBLEMA (incidente 31/07/2026): o motor passou o dia inteiro sem publicar
// nenhum post e o fundador só descobriu por acaso. O único registro ficava nos
// logs do Trigger.dev, acessíveis apenas com credencial de produção. A causa
// (rodízio caindo em carousel/image — formatos cujas lanes estavam desligadas
// pelo M-187) era invisível externamente.
//
// SOLUÇÃO: cada execução do cron enqueue-for-active-accounts grava no banco:
//   • enqueue_runs    — cabeçalho (quando, para qual conta, totais).
//   • enqueue_run_slots — detalhe de CADA slot, incluindo o MOTIVO LEGÍVEL
//     em PT-BR quando o slot ficou vazio. O motivo é o coração da solução:
//     um contador sem motivo não teria ajudado o diagnóstico.
//
// CONTRATO DE RESILIÊNCIA:
//   • Toda operação de telemetria é best-effort: falha ao gravar → log de aviso,
//     enqueue CONTINUA. A publicação nunca é interrompida por problema de telemetria.
//   • A limpeza de retenção (30 dias) roda antes de gravar, também best-effort.
//   • NUNCA lança exceção para o chamador.
//
// RETENÇÃO: 30 dias. O banco free do Supabase tem 500 MB; com ~10 slots/dia por
// conta, uma conta gera ~300 linhas de slot/mês — margem confortável mesmo com
// N contas ativas. A limpeza é um DELETE simples antes da inserção do run.

import { logger } from "@trigger.dev/sdk";
import { lt } from "drizzle-orm";
import { db } from "../db/client.js";
import { enqueueRuns, enqueueRunSlots } from "../db/schema.js";
import type { EnqueueLane } from "../db/schema.js";

/** Quantos dias manter os registros de telemetria no banco. */
const RETENTION_DAYS = 30;

// ─── Tipos públicos ───────────────────────────────────────────────────────────

/** Detalhe de um slot individual de publicação. */
export interface SlotRecord {
  scheduledFor: Date;
  /** Formato sorteado pelo rodízio M-69/M-141 ('image'|'carousel'|'video').
   *  undefined quando o slot foi pulado por janela já ocupada (M-138). */
  formatPicked?: string;
  /** Lane que serviu o slot, ou 'vazio' quando nenhuma serviu. */
  laneUsed: EnqueueLane;
  /** Motivo legível em PT-BR quando laneUsed='vazio' ou 'slot-ocupado'.
   *  Obrigatório nesses dois casos; omitido nas lanes de sucesso. */
  emptyReason?: string;
}

// ─── API pública ──────────────────────────────────────────────────────────────

/**
 * M-188 — Grava a telemetria de UM RUN (cabeçalho + slots) no banco.
 *
 * Chamado ao final de cada conta no loop do enqueue. NUNCA lança: qualquer
 * erro de banco é logado como aviso e ignorado — o contrato de resiliência
 * exige que falha de telemetria nunca interrompa a publicação.
 *
 * @param socialAccountId  ID da conta social processada.
 * @param userId           Dono da conta.
 * @param slots            Lista de slots (ordem não importa, gravada em batch).
 * @param skipReason       Quando a conta foi pulada inteiramente (sem slots),
 *                         o motivo legível em PT-BR (ex.: "sem plano ativo").
 *                         Null = conta foi processada normalmente.
 */
export async function recordEnqueueRun(input: {
  socialAccountId: string;
  userId: string;
  slots: SlotRecord[];
  skipReason?: string;
}): Promise<void> {
  const { socialAccountId, userId, slots, skipReason } = input;

  // ── Limpeza de retenção (best-effort, antes de gravar) ───────────────────
  // Roda ANTES do INSERT para que o banco nunca chegue ao limite antes de
  // qualquer falha do insert. Não aguarda resultado: o cron não pode ficar
  // preso num DELETE lento. O `void` explícito sinaliza intencional fire-and-
  // forget; erros são capturados para não gerar UnhandledPromiseRejection.
  void purgueOldRuns().catch((err) => {
    logger.warn("[M-188] telemetria: falha na limpeza de retenção (ignorada)", {
      error: err instanceof Error ? err.message : String(err),
    });
  });

  try {
    const slotsEnqueued = slots.filter(
      (s) => s.laneUsed !== "vazio" && s.laneUsed !== "slot-ocupado"
    ).length;

    // ── INSERT do cabeçalho ─────────────────────────────────────────────────
    const [run] = await db
      .insert(enqueueRuns)
      .values({
        socialAccountId,
        userId,
        slotsPlanned: slots.length,
        slotsEnqueued,
        skipReason: skipReason ?? null,
      })
      .returning({ id: enqueueRuns.id });

    if (!run) {
      // Improvável, mas se o banco não devolver o id não conseguimos inserir os slots.
      logger.warn(
        "[M-188] telemetria: INSERT em enqueue_runs não devolveu id (slots omitidos)",
        { socialAccountId }
      );
      return;
    }

    // ── INSERT dos slots (batch único) ──────────────────────────────────────
    if (slots.length > 0) {
      await db.insert(enqueueRunSlots).values(
        slots.map((s) => ({
          runId: run.id,
          scheduledFor: s.scheduledFor,
          formatPicked: s.formatPicked ?? null,
          laneUsed: s.laneUsed,
          emptyReason: s.emptyReason ?? null,
        }))
      );
    }

    logger.info("[M-188] telemetria: run gravado", {
      runId: run.id,
      socialAccountId,
      slotsPlanned: slots.length,
      slotsEnqueued,
      skipReason: skipReason ?? null,
    });
  } catch (err) {
    // CONTRATO DE RESILIÊNCIA: falha de telemetria é aviso, nunca erro fatal.
    logger.warn("[M-188] telemetria: falha ao gravar run (enqueue continua)", {
      socialAccountId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ─── Helpers internos ─────────────────────────────────────────────────────────

/**
 * Deleta runs E slots mais antigos que RETENTION_DAYS.
 *
 * Slots são deletados primeiro pelo `created_at` (índice não existe, mas a
 * tabela é pequena — ~90 linhas/mês/conta) para que não fiquem órfãos quando
 * o run-pai for deletado logo depois. Sem FK ON DELETE CASCADE para evitar
 * lock de inserção; a consistência é mantida pela ordem de deleção aqui.
 *
 * PORQUÊ deletar slots por created_at e não por run_id: buscar os run_ids
 * antigos e depois deletar slots por run_id seria 2 queries + risco de lista
 * grande. Um DELETE por data corta tudo de uma vez e é seguro para logs.
 */
async function purgueOldRuns(): Promise<void> {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  // Slots primeiro: evita que fiquem órfãos quando o run-pai for deletado.
  await db.delete(enqueueRunSlots).where(lt(enqueueRunSlots.createdAt, cutoff));
  await db.delete(enqueueRuns).where(lt(enqueueRuns.ranAt, cutoff));
}
