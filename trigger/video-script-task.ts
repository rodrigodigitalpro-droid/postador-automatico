// trigger/video-script-task.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { db } from "../src/db/client.js";
import { socialAccounts, videoScripts } from "../src/db/schema.js";
import {
  generateVideoScript,
  planScenes,
  DEFAULT_MONTHLY_CREDIT_BUDGET,
  DEFAULT_VIDEOS_PER_MONTH,
  MIN_PER_VIDEO_BUDGET,
  SCRIPT_FORMATS,
} from "../src/generation/script-writer.js";

// ============================================================
// M-53 — video-script-task: gera 1 roteiro de vídeo credit-aware (Roteirista)
//
// Disparável ON-DEMAND pelo painel (botão "Gerar roteiro agora") via REST.
//
// CONTABILIDADE DE CRÉDITOS (mês CIVIL atual):
//   remaining   = monthlyCreditBudget − Σ(creditsEstimated dos roteiros do mês)
//   restantes   = max(1, videosPerMonth − scriptsFeitosNoMes)
//   perVideoBudget = max(MIN_PER_VIDEO_BUDGET, floor(remaining / restantes))
//
// Ou seja: divide o que SOBROU do orçamento entre os vídeos que ainda FALTAM
// fazer no mês, com um piso de MIN_PER_VIDEO_BUDGET para sempre render um
// roteiro decente. O planejador (planScenes) dimensiona duração/cenas a partir
// desse orçamento.
//
// AGENDA (autopilot M-33): esta task NÃO está fiada na agenda por padrão — é
// on-demand. Para ligar nos "dias de avatar", veja a nota no fim do arquivo.
// ============================================================

/** Início do mês civil atual (dia 1, 00:00 UTC). */
function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export const videoScriptTask = task({
  id: "video-script-task",
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 2000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    /** Conta social para a qual gerar (obrigatório — define nicho + handle). */
    socialAccountId: string;
    /** Quando presente, exige que a conta pertença a ele (defesa em profundidade). */
    userId?: string;
    /** Override opcional do nicho (default: nicho da conta). */
    niche?: string;
    /**
     * ROTEIRO EM LOOP (seamless loop) — ortogonal ao formato. Default false.
     * Quando true, o roteiro é escrito pra emendar a última fala na primeira.
     */
    loop?: boolean;
  }) => {
    if (!payload.socialAccountId) {
      throw new AbortTaskRunError("video-script-task requer socialAccountId");
    }

    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, payload.socialAccountId))
      .limit(1);

    if (!account) {
      throw new AbortTaskRunError("conta social não encontrada");
    }
    if (payload.userId && account.userId !== payload.userId) {
      throw new AbortTaskRunError("conta social não pertence ao usuário");
    }

    const monthlyBudget = account.monthlyCreditBudget ?? DEFAULT_MONTHLY_CREDIT_BUDGET;
    const videosPerMonth = account.videosPerMonth ?? DEFAULT_VIDEOS_PER_MONTH;
    const monthStart = startOfCurrentMonth();

    // Contabilidade "esperta" (Roteirista v2): só roteiros USADOS (used=true)
    // descontam o orçamento. count = total GERADO no mês (alimenta a rotação de
    // formato); usedCount = usados no mês (alimenta o orçamento por vídeo).
    const [agg] = await db
      .select({
        spent: sql<number>`COALESCE(SUM(CASE WHEN ${videoScripts.used} THEN ${videoScripts.creditsEstimated} ELSE 0 END), 0)`,
        usedCount: sql<number>`COALESCE(SUM(CASE WHEN ${videoScripts.used} THEN 1 ELSE 0 END), 0)`,
        count: sql<number>`COUNT(*)`,
      })
      .from(videoScripts)
      .where(
        and(
          eq(videoScripts.userId, account.userId),
          gte(videoScripts.createdAt, monthStart)
        )
      );

    const spent = Number(agg?.spent ?? 0);
    const usedThisMonth = Number(agg?.usedCount ?? 0);
    const doneThisMonth = Number(agg?.count ?? 0);

    const remaining = Math.max(0, monthlyBudget - spent);
    // perVideoBudget = remaining / (videosPerMonth − usadosNoMes), piso MIN.
    const videosLeft = Math.max(1, videosPerMonth - usedThisMonth);
    const perVideoBudget = Math.max(
      MIN_PER_VIDEO_BUDGET,
      Math.floor(remaining / videosLeft)
    );

    const plan = planScenes(perVideoBudget);

    // ── ROTAÇÃO DETERMINÍSTICA DE FORMATO (Roteirista v2) ──
    // formatos[scriptsThisMonth % 5] cicla ferramentas→tutorial→erro→mito→noticia
    // a cada roteiro gerado no mês, garantindo variedade. Usa doneThisMonth (o
    // total já gerado neste mês civil) como índice — o PRÓXIMO roteiro é este.
    const format = SCRIPT_FORMATS[doneThisMonth % SCRIPT_FORMATS.length];

    // ROTEIRO EM LOOP (seamless loop) — ortogonal ao formato. Default false.
    const loop = payload.loop ?? false;

    logger.info("video-script-task: orçamento calculado", {
      socialAccountId: account.id,
      monthlyBudget,
      spent,
      remaining,
      doneThisMonth,
      usedThisMonth,
      videosLeft,
      perVideoBudget,
      format,
      loop,
      sceneCount: plan.sceneCount,
      sceneDurationS: plan.sceneDurationS,
      creditsEstimated: plan.creditsEstimated,
    });

    const niche = payload.niche?.trim() || account.nicho?.trim() || "IA no dia a dia";
    const instagramHandle = account.platformUsername?.trim() || "perfil";

    // M-70 — ANTI-REPETIÇÃO DE TÓPICO: temas dos roteiros recentes da conta → o
    // gerador traz ângulo/ferramentas DIFERENTES (a rotação só cobre formato).
    const recent = await db
      .select({ topic: videoScripts.topic })
      .from(videoScripts)
      .where(eq(videoScripts.userId, account.userId))
      .orderBy(desc(videoScripts.createdAt))
      .limit(8);
    const recentTopics = recent.map((r) => r.topic).filter((t): t is string => Boolean(t));

    const script = await generateVideoScript({
      niche,
      budgetCredits: perVideoBudget,
      instagramHandle,
      format,
      loop,
      recentTopics,
    });

    const id = randomUUID();
    await db.insert(videoScripts).values({
      id,
      userId: account.userId,
      socialAccountId: account.id,
      topic: script.topic,
      format: script.format,
      sceneCount: script.sceneCount,
      sceneDurationS: script.sceneDurationS,
      creditsEstimated: script.creditsEstimated,
      payload: JSON.stringify(script),
    });

    logger.info("video-script-task: roteiro salvo", {
      id,
      topic: script.topic,
      format: script.format,
      sceneCount: script.sceneCount,
      creditsEstimated: script.creditsEstimated,
    });

    return {
      id,
      topic: script.topic,
      format: script.format,
      sceneCount: script.sceneCount,
      creditsEstimated: script.creditsEstimated,
    };
  },
});

// ============================================================
// COMO LIGAR NA AGENDA DO AUTOPILOT (M-33) — "dias de avatar"
// ------------------------------------------------------------
// Hoje a task é ON-DEMAND (botão no painel). Para gerar roteiros
// automaticamente nos dias de avatar, o caminho mais limpo é:
//
//   1. Em trigger/enqueue-for-active-accounts.ts (o cron que varre as contas
//      ativas e respeita scheduleDays/scheduleTimes), nos dias marcados como
//      "avatar" (ex.: 2-3 dias/semana definidos pelo usuário), em vez de
//      enfileirar imagem/carrossel, disparar:
//          await videoScriptTask.trigger({ socialAccountId: account.id });
//
//   2. Ou criar uma agenda própria: marcar em social_accounts quais
//      scheduleDays são "de avatar" e, nesses dias, o scheduler chama esta
//      task. A cadência alvo é ~2-3 reels de avatar/semana + imagens/
//      carrosséis nos demais dias (ver docs/MELHORIAS.md §4, M-53).
//
// A contabilidade de créditos acima já protege contra estouro do orçamento
// mensal seja qual for o gatilho (on-demand ou agendado).
// ============================================================
