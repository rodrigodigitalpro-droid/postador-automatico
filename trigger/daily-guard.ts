// trigger/daily-guard.ts
//
// M-207 — A GUARDA DO DIA: o motor confere a si mesmo, tenta consertar, e só
// então avisa o dono.
//
// ── POR QUE ISTO EXISTE ───────────────────────────────────────────────────
// Mandato do fundador (13/08/2026): "o postador tá deixando a desejar, não
// postou nada, era pra ser automático e eu não precisar ficar em cima o tempo
// todo pra funcionar". E logo depois a pergunta que define o desenho: "por
// que essas falhas consecutivas? não tem como evitar essas falhas?".
//
// A resposta honesta: as falhas da semana (Story que não saiu, radar seco,
// conteúdo velho, dia com 1 post de 3) tinham UMA causa comum — nada no
// sistema verificava o próprio resultado. O motor executava e nunca perguntava
// "o que eu produzi está certo?". Todas passaram nos testes. Todas foram
// descobertas pelo dono olhando o Instagram.
//
// ── A ORDEM IMPORTA: CONSERTAR ANTES DE AVISAR ────────────────────────────
// Um alerta que só diz "faltou post" transfere o trabalho de volta pro dono —
// que é exatamente do que ele reclamou. Então a guarda:
//   1. MEDE      — quantos posts o dia tem, quanto material sobrou no radar;
//   2. CONSERTA  — falta post? reexecuta o planejamento. Radar seco? varre.
//   3. RE-MEDE   — a tentativa resolveu?
//   4. AVISA     — só se ainda estiver ruim depois de tentar.
// Se nada chega por e-mail, é porque está tudo certo — não porque ninguém
// olhou.
//
// ── SILÊNCIO É O ESTADO NORMAL ────────────────────────────────────────────
// E-mail só quando há problema que a guarda NÃO conseguiu resolver sozinha.
// Alerta que chega todo dia vira ruído e deixa de ser lido — e aí o próximo
// problema de verdade passa batido.
import { schedules, task, logger } from "@trigger.dev/sdk";
import { and, eq, gte, lt, isNull, sql as raw } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, viralCandidates } from "../src/db/schema.js";
import { sendEmail } from "../src/notifications/resend.js";
// M-207 — as REGRAS puras vivem no core (testáveis sem banco nem SDK).
import {
  avaliaDia,
  montaAviso,
  janelaDoDiaBrt,
  ALVO_POSTS_DIA,
  PISO_ESTOQUE_VIDEO,
} from "../src/orchestration/daily-guard-core.js";
import { enqueueForActiveAccountsRunTask } from "./enqueue-for-active-accounts.js";
import { discoverViralClipsRunTask } from "./discover-viral-clips.js";
// M-207 — MESMO destinatário do watchdog (env ALERT_EMAIL ou o dono no banco).
import { resolveAlertEmail } from "./watchdog.js";
// M-207b — o relatório semanal perdeu o cron próprio (teto de 10 schedules do
// plano free) e é invocado daqui às segundas. Mesmo horário que ele já tinha.
import { sendWeeklyReportTask } from "./send-weekly-report.js";

export const dailyGuardRunTask = task({
  id: "daily-guard-run",
  maxDuration: 900,
  run: async () => {
    const agora = new Date();
    const { de, ate } = janelaDoDiaBrt(agora);

    // ── M-207b — SEGUNDA-FEIRA: dispara o relatório semanal ──────────────
    // Ele rodava `0 11 * * 1` e esta guarda roda `0 11 * * *`; o teto de 10
    // schedules do plano free obrigou a consolidar. Best-effort: falha aqui
    // NUNCA impede a guarda de fazer o trabalho dela, que é o que segura a
    // publicação do dia.
    if (agora.getUTCDay() === 1) {
      try {
        await sendWeeklyReportTask.trigger();
        logger.info("daily-guard: relatório semanal disparado (segunda-feira)");
      } catch (err) {
        logger.error("daily-guard: falha ao disparar o relatório semanal", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const contarPostsDoDia = async () => {
      const r = await db
        .select({ n: raw<number>`count(*)::int` })
        .from(publications)
        .where(and(gte(publications.scheduledFor, de), lt(publications.scheduledFor, ate)));
      return r[0]?.n ?? 0;
    };
    const contarEstoqueVideo = async () => {
      const r = await db
        .select({ n: raw<number>`count(*)::int` })
        .from(viralCandidates)
        .where(
          and(
            eq(viralCandidates.status, "new"),
            isNull(viralCandidates.judgeNote),
            raw`(${viralCandidates.sourcePlatform} = 'youtube' OR ${viralCandidates.videoUrl} IS NOT NULL)`
          )
        );
      return r[0]?.n ?? 0;
    };

    // ── 1. MEDE ────────────────────────────────────────────────────────
    let postsDoDia = await contarPostsDoDia();
    let estoqueVideo = await contarEstoqueVideo();
    const antes = { postsDoDia, estoqueVideo };
    let diag = avaliaDia({ postsDoDia, estoqueVideo });

    logger.info("daily-guard: estado do dia", { ...antes, ...diag });
    if (diag.ok) {
      return { ok: true, ...antes, tentouEnqueue: false, tentouVarredura: false, avisou: false };
    }

    // ── 2. CONSERTA ────────────────────────────────────────────────────
    // A varredura vem PRIMEIRO de propósito: o replanejamento só consegue
    // montar reel se houver material, então repor o estoque antes evita que
    // o enqueue rode a seco e devolva print/carrossel de novo (o caso 11/08).
    let tentouVarredura = false;
    if (diag.radarSeco) {
      tentouVarredura = true;
      logger.warn("daily-guard: estoque de vídeo baixo — varredura extra", { estoqueVideo });
      try {
        await discoverViralClipsRunTask.triggerAndWait().unwrap();
        estoqueVideo = await contarEstoqueVideo();
      } catch (err) {
        logger.error("daily-guard: varredura extra falhou", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    let tentouEnqueue = false;
    if (diag.faltamPosts > 0) {
      tentouEnqueue = true;
      logger.warn("daily-guard: dia incompleto — replanejando", {
        postsDoDia,
        faltam: diag.faltamPosts,
      });
      try {
        // Idempotente por janela: o enqueue pula slot já ocupado (M-138).
        await enqueueForActiveAccountsRunTask.triggerAndWait().unwrap();
      } catch (err) {
        logger.error("daily-guard: replanejamento falhou", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 3. RE-MEDE ─────────────────────────────────────────────────────
    postsDoDia = await contarPostsDoDia();
    estoqueVideo = await contarEstoqueVideo();
    diag = avaliaDia({ postsDoDia, estoqueVideo });
    logger.info("daily-guard: depois da tentativa", { postsDoDia, estoqueVideo, ...diag });

    if (diag.ok) {
      // Consertou sozinho — o dono não precisa saber. É o objetivo.
      return { ok: true, ...antes, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: false };
    }

    // ── 4. AVISA (só agora) ────────────────────────────────────────────
    const apiKey = process.env.RESEND_API_KEY;
    const destino = await resolveAlertEmail();
    if (!apiKey || !destino) {
      logger.warn("daily-guard: problema aberto mas sem canal de aviso configurado", {
        temApiKey: !!apiKey,
        temDestino: !!destino,
      });
      return { ok: false, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: false };
    }
    const { subject, html } = montaAviso({
      postsDoDia,
      alvo: ALVO_POSTS_DIA,
      estoqueVideo,
      tentouEnqueue,
      tentouVarredura,
    });
    try {
      await sendEmail(apiKey, { to: destino, subject, html });
      logger.info("daily-guard: aviso enviado", { subject });
    } catch (err) {
      logger.error("daily-guard: falha ao enviar aviso", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { ok: false, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: false };
    }
    return { ok: false, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: true };
  },
});

// ============================================================
// Casca de cron. 11:00 UTC = 08:00 BRT — duas horas depois do enqueue das
// 06:00, tempo de as montagens fecharem, e ainda de manhã: sobra o dia
// inteiro para os posts que a guarda recuperar saírem nas janelas de pico.
// ============================================================
export const dailyGuardTask = schedules.task({
  id: "daily-guard",
  cron: "0 11 * * *",
  run: async () => {
    return await dailyGuardRunTask.triggerAndWait().unwrap();
  },
});
