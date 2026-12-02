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
import {
  publications,
  publicationTargets,
  socialAccounts,
  viralCandidates,
} from "../src/db/schema.js";
// M-209 — o aviso é gravado em system_alerts antes da entrega (o e-mail
// morria com 403 e 16/16 avisos se perderam sem deixar rastro).
import { registraAlerta } from "../src/notifications/alert-log.js";
// M-207 — as REGRAS puras vivem no core (testáveis sem banco nem SDK).
import {
  avaliaDia,
  montaAviso,
  janelaDoDiaBrt,
  esperaAteQue,
  redesQuebradas,
  deveAutoPausar,
  semPlataforma,
  candidatoUtilizavel,
  type FalhaRede,
  ALVO_POSTS_DIA,
  PISO_ESTOQUE_VIDEO,
} from "../src/orchestration/daily-guard-core.js";
// M-239 — régua única do X_TRENDS_ONLY para o estoque do dono.
import { radarOwnerId, xTrendsOnlyFor } from "../src/orchestration/x-trends-only.js";
import { loadRadarSupply } from "../src/intelligence/radar-autopilot.js";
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
      // M-239 (revisão) — sob X_TRENDS_ONLY o picker do dono só consome vídeo
      // do X de IA; os 'new' de YouTube/Reddit/Bluesky que sobraram no banco
      // inflavam este estoque e o radarSeco nunca disparava a varredura extra
      // justo quando o X de IA zerou. Mede com a MESMA régua do picker.
      const dono = radarOwnerId();
      if (dono && xTrendsOnlyFor(dono)) {
        return (await loadRadarSupply(dono, { xTrendsOnly: true })).comVideo;
      }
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
    // M-213 — o que o radar das 04:00 TROUXE hoje. Às 08:00 o estoque está
    // no mínimo por construção (o enqueue das 06:00 acabou de consumir); o
    // sinal de "radar seco" é este, não o leftover. discovered_at é
    // timestamptz e `de` já é o início do dia BRT em UTC.
    // (Desde a Fase 14 o radar roda 05:30 BRT — 08:30 UTC — e em mais cinco
    // horas do dia; a conta segue sendo "o que entrou desde a meia-noite BRT".)
    //
    // Fase 14 (1d) — SÓ CANDIDATO UTILIZÁVEL. A varredura passou a gravar o
    // que o juiz REPROVOU, como 'dismissed' com o motivo. A contagem crua do
    // dia (count(*) de tudo que entrou) passaria a somar esses reprovados: um
    // radar que leu 12 posts e reprovou os 12 pareceria "trouxe 12", e a
    // varredura de resgate não dispararia no dia sem material. Lê o status de
    // cada linha do dia (são dezenas) e conta pela regra pura do core.
    const contarDescobertosHoje = async () => {
      const linhas = await db
        .select({
          status: viralCandidates.status,
          failReason: viralCandidates.failReason,
        })
        .from(viralCandidates)
        .where(gte(viralCandidates.discoveredAt, de));
      return linhas.filter(candidatoUtilizavel).length;
    };
    // M-211 — resumo POR REDE dos alvos dos posts do dia. O TikTok ficou 11
    // dias com 0/32 e ninguém soube: a publicação-mãe vira 'published' se
    // qualquer rede publicou, e nada olhava publication_targets. O join por
    // scheduled_for usa a MESMA janela BRT dos posts do dia.
    const falhasPorRede = async (j: { de: Date; ate: Date }): Promise<FalhaRede[]> => {
      const rows = await db
        .select({
          platform: publicationTargets.platform,
          failed: raw<number>`count(*) filter (where ${publicationTargets.status} = 'failed')::int`,
          published: raw<number>`count(*) filter (where ${publicationTargets.status} = 'published')::int`,
          motivo: raw<string | null>`max(${publicationTargets.failureReason})`,
        })
        .from(publicationTargets)
        .innerJoin(publications, eq(publicationTargets.publicationId, publications.id))
        .where(and(gte(publications.scheduledFor, j.de), lt(publications.scheduledFor, j.ate)))
        .groupBy(publicationTargets.platform);
      return rows.map((r) => ({
        platform: r.platform,
        failed: r.failed ?? 0,
        published: r.published ?? 0,
        motivo: r.motivo ?? null,
      }));
    };

    // ── 1. MEDE ────────────────────────────────────────────────────────
    let postsDoDia = await contarPostsDoDia();
    let estoqueVideo = await contarEstoqueVideo();
    let descobertosHoje = await contarDescobertosHoje();
    let falhas = await falhasPorRede({ de, ate });
    const antes = { postsDoDia, estoqueVideo, descobertosHoje, falhas };
    let diag = avaliaDia({ postsDoDia, estoqueVideo, descobertosHoje, falhasPorRede: falhas });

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
        // M-213 — seedOffset=1: o cron (08:30 UTC; eram 07:00) e a guarda
        // (11:00 UTC) caem na MESMA janela de 6h da rotação → mesma semente →
        // as 16 queries que o dedup acabou de esgotar. Deslocar a semente
        // varre outro trecho.
        // Fase 14 (1d) — a task da varredura roda UMA por vez (fila própria):
        // se uma hora do cron ou o "Vasculhar agora" estiver rodando, esta
        // espera a vez em vez de varrer junto. As horas do cron (01:30, 08:30,
        // 12:30, 16:30, 19:30 e 22:30 UTC) não encostam nas 11:00.
        await discoverViralClipsRunTask
          .triggerAndWait({ seedOffset: 1, trigger: "guard" })
          .unwrap();
        estoqueVideo = await contarEstoqueVideo();
        descobertosHoje = await contarDescobertosHoje();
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
        // M-213 — o enqueue dispara os assemble-* e RETORNA (fire-and-forget,
        // ~400 ms); a linha em publications nasce 60-90 s depois. Re-medir na
        // hora dava ok:false em 16/16 dias tendo consertado 15. Espera o dia
        // fechar ou 8 min — e então mede o que existe de verdade.
        const fechou = await esperaAteQue(
          async () => (await contarPostsDoDia()) >= ALVO_POSTS_DIA,
          { timeoutMs: 8 * 60_000, intervaloMs: 30_000 }
        );
        logger.info("daily-guard: espera pelas montagens", { fechou });
      } catch (err) {
        logger.error("daily-guard: replanejamento falhou", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── M-211 — REDE QUEBRADA: 3 dias seguidos de 100% falha → PAUSA ────
    // Consertar antes de avisar: quando a causa é externa (capacidade do
    // provedor, bloqueio da rede), o conserto possível é parar de acumular
    // falha muda. A rede sai das redes-padrão da conta; o dono reativa no
    // painel quando o problema passar. Hoje já conta como 1 dia.
    const pausadas: string[] = [];
    for (const rede of diag.redesQuebradas) {
      let dias = 1;
      for (const k of [1, 2]) {
        const j = janelaDoDiaBrt(new Date(agora.getTime() - k * 86_400_000));
        const naquele = redesQuebradas(await falhasPorRede(j));
        if (naquele.some((r) => r.platform === rede.platform)) dias++;
      }
      if (!deveAutoPausar(dias)) continue;
      try {
        const contas = await db
          .select({ id: socialAccounts.id, defaultPlatforms: socialAccounts.defaultPlatforms })
          .from(socialAccounts)
          .where(eq(socialAccounts.isActive, true));
        for (const c of contas) {
          if (!(c.defaultPlatforms ?? "").includes(`"${rede.platform}"`)) continue;
          await db
            .update(socialAccounts)
            .set({ defaultPlatforms: semPlataforma(c.defaultPlatforms, rede.platform) })
            .where(eq(socialAccounts.id, c.id));
          pausadas.push(rede.platform);
          logger.error(
            "daily-guard: M-211 — rede PAUSADA pelo motor após dias seguidos de 100% falha",
            { platform: rede.platform, dias, socialAccountId: c.id, motivo: rede.motivo }
          );
        }
      } catch (err) {
        logger.error("daily-guard: M-211 — falha ao pausar rede", {
          platform: rede.platform,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 3. RE-MEDE ─────────────────────────────────────────────────────
    postsDoDia = await contarPostsDoDia();
    estoqueVideo = await contarEstoqueVideo();
    descobertosHoje = await contarDescobertosHoje();
    falhas = await falhasPorRede({ de, ate });
    diag = avaliaDia({ postsDoDia, estoqueVideo, descobertosHoje, falhasPorRede: falhas });
    logger.info("daily-guard: depois da tentativa", {
      postsDoDia,
      estoqueVideo,
      descobertosHoje,
      ...diag,
    });

    if (diag.ok) {
      // Consertou sozinho — o dono não precisa saber. É o objetivo.
      return { ok: true, ...antes, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: false };
    }

    // ── 4. AVISA (só agora) ────────────────────────────────────────────
    // M-209 — registraAlerta grava SEMPRE (aparece no painel) e entrega se
    // houver canal; nunca lança. Antes, sem RESEND_API_KEY ou com 403 do
    // Resend, o aviso simplesmente sumia.
    const { subject, html } = montaAviso({
      postsDoDia,
      alvo: ALVO_POSTS_DIA,
      estoqueVideo,
      tentouEnqueue,
      tentouVarredura,
      // M-211 — qual rede, quantas falhas, o motivo literal e se foi pausada.
      redesQuebradas: diag.redesQuebradas.map((r) => ({
        ...r,
        pausada: pausadas.includes(r.platform),
      })),
    });
    const alerta = await registraAlerta({
      source: "daily-guard",
      severity: "warn",
      subject,
      html,
      to: await resolveAlertEmail(),
    });
    logger.warn("daily-guard: aviso registrado", {
      subject,
      gravado: alerta.gravado,
      entregue: alerta.entregue,
      via: alerta.via,
      erroEntrega: alerta.erro,
    });
    return {
      ok: false,
      postsDoDia,
      estoqueVideo,
      tentouEnqueue,
      tentouVarredura,
      avisou: alerta.entregue,
      alertaId: alerta.id,
      redesQuebradas: diag.redesQuebradas.map((r) => r.platform),
      pausadas,
    };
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
