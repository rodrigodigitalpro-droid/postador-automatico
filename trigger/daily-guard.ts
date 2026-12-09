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
//
// ── Fase 14 (1f) — DOIS TEMPOS ────────────────────────────────────────────
// O cron roda às 11:00 e às 23:00 UTC (um schedule só). A MANHÃ (08:00 de
// Brasília) mede e conserta como antes, mas não espera as montagens nem cobra
// os posts — o dia ainda tem cinco varreduras, e cada uma repõe o que falta
// na conta do dono. O FECHAMENTO (20:00) faz a última reposição do dono,
// espera as montagens com checkpoint (sem cobrança), mede e avisa. Antes a
// espera de 8 min era um setTimeout com o processo vivo: 481 s cobrados por
// dia. Regras puras em daily-guard-core.ts (faseDaGuardaOf, guardaDeveAvisar).
import { schedules, task, logger, wait } from "@trigger.dev/sdk";
import { and, eq, gte, lt, isNull, sql as raw } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  produtorVagas,
  publications,
  publicationTargets,
  socialAccounts,
  viralCandidates,
} from "../src/db/schema.js";
// P-0009 — o produtor na guarda: a vaga do carrossel que falhou tenta de novo
// (§8.18.8) e o post que o Revisor não liberou até a hora da vaga expira.
import { inArray } from "drizzle-orm";
import { aExpirar, condicaoEmEspera } from "../src/brand/revisao.js";
import { vagasParaRepetir } from "../src/brand/gancho-carrossel.js";
import { vagasDoDia, agoraBrt } from "../src/brand/vagas.js";
import { ownerRegime, playbookRegimeFor } from "../src/orchestration/owner-regime.js";
import { regraDaGuarda, type RegraDaGuarda } from "../src/brand/guarda-da-grade.js";
import { produtorPlaybook } from "./produtor-playbook.js";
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
  // Fase 14 (1f) — as duas fases da guarda.
  faseDaGuardaOf,
  guardaDeveAvisar,
  type FaseDaGuarda,
} from "../src/orchestration/daily-guard-core.js";
import { envFlag } from "../src/config/env.js";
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

/** Fase 14 (1f) — payload da guarda. Sem payload = a manhã (a guarda de antes). */
export interface DailyGuardPayload {
  fase?: FaseDaGuarda;
}

/**
 * Fase 14 (1f) — espera COM CHECKPOINT: o run fica suspenso no Trigger.dev e
 * não cobra pelo tempo parado (o setTimeout de antes mantinha o processo vivo
 * e cobrava os 8 min). É a espera que a guarda passa para esperaAteQue.
 */
async function esperaSemCobrar(ms: number): Promise<void> {
  await wait.for({ seconds: Math.max(1, Math.ceil(ms / 1000)) });
}

/** Quanto a guarda espera as montagens antes de medir de novo (M-213). */
const ESPERA_DAS_MONTAGENS = { timeoutMs: 8 * 60_000, intervaloMs: 30_000 } as const;

export const dailyGuardRunTask = task({
  id: "daily-guard-run",
  maxDuration: 900,
  run: async (payload?: DailyGuardPayload) => {
    const agora = new Date();
    const { de, ate } = janelaDoDiaBrt(agora);
    // Fase 14 (1f) — qual das duas execuções do dia. Sem fase é a manhã.
    const fase: FaseDaGuarda = payload?.fase === "fechamento" ? "fechamento" : "manha";
    const fechamentoLigado = envFlag("DAILY_GUARD_CLOSING", true);
    if (fase === "fechamento" && !fechamentoLigado) {
      logger.info(
        "daily-guard: fechamento desligado (DAILY_GUARD_CLOSING=off) — nada a fazer"
      );
      return { ok: true, fase, skipped: true };
    }

    // ── M-207b — SEGUNDA-FEIRA: dispara o relatório semanal ──────────────
    // Ele rodava `0 11 * * 1` e esta guarda roda às 11:00 UTC; o teto de 10
    // schedules do plano free obrigou a consolidar. Best-effort: falha aqui
    // NUNCA impede a guarda de fazer o trabalho dela, que é o que segura a
    // publicação do dia. Fase 14 (1f) — só na manhã: o fechamento de segunda
    // (23:00 UTC, ainda segunda) mandaria o relatório de novo no mesmo dia.
    if (fase === "manha" && agora.getUTCDay() === 1) {
      try {
        await sendWeeklyReportTask.trigger();
        logger.info("daily-guard: relatório semanal disparado (segunda-feira)");
      } catch (err) {
        logger.error("daily-guard: falha ao disparar o relatório semanal", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── P-0009 — O PRODUTOR NA GUARDA (best-effort: nunca impede o resto) ──
    // 1) PORTÃO DO REVISOR: post do produtor ainda aguardando (ou devolvido)
    //    com a hora da vaga passada expira, com o motivo; a vaga fica `falhou`.
    // 2) Manhã (8 h BRT): a vaga do carrossel `falhou` com a hora à frente é
    //    disparada de novo (a task toma a vaga: reservada ou falhou).
    if (ownerRegime() === "playbook") try {
      const espera = await db
        .select({ id: publications.id, revisao: publications.revisao, scheduledFor: publications.scheduledFor, status: publications.status })
        .from(publications)
        .where(condicaoEmEspera());
      const devolvidos = await db
        .select({ id: publications.id, revisao: publications.revisao, scheduledFor: publications.scheduledFor, status: publications.status })
        .from(publications)
        .where(and(eq(publications.origem, "produtor"), eq(publications.revisao, "devolvido")));
      const expira = aExpirar([...espera, ...devolvidos], agora);
      if (expira.length) {
        await db
          .update(publications)
          .set({ revisao: "expirado", revisaoMotivo: "o Revisor não liberou até a hora da vaga; não sai sem revisão", updatedAt: agora })
          .where(inArray(publications.id, expira));
        await db
          .update(produtorVagas)
          .set({ status: "falhou", motivo: "expirado sem a revisão" })
          .where(inArray(produtorVagas.publicationId, expira));
        logger.warn(`[produtor] ${expira.length} post(s) expiraram sem a revisão`, { ids: expira });
      }
      const dono = radarOwnerId();
      if (fase === "manha" && dono) {
        const contas = await db
          .select({ id: socialAccounts.id, userId: socialAccounts.userId, parametrosMarca: socialAccounts.parametrosMarca })
          .from(socialAccounts)
          .where(and(eq(socialAccounts.userId, dono), eq(socialAccounts.platform, "instagram"), eq(socialAccounts.isActive, true)));
        const { data } = agoraBrt(agora);
        for (const conta of contas) {
          const params = playbookRegimeFor(conta.userId, conta.parametrosMarca);
          if (!params) continue;
          const linhas = await db
            .select()
            .from(produtorVagas)
            .where(and(eq(produtorVagas.socialAccountId, conta.id), eq(produtorVagas.dataBrt, data), eq(produtorVagas.status, "falhou")));
          for (const r of vagasParaRepetir(linhas, vagasDoDia(params, data), agora)) {
            const { idempotencyKey, ...payload } = r;
            await produtorPlaybook.trigger(payload, { idempotencyKey });
            logger.info("[produtor] vaga do carrossel que falhou: disparada de novo", { vaga: r.vaga.vaga, dataBrt: r.dataBrt });
          }
        }
      }
    } catch (err) {
      logger.warn(`[produtor] a guarda do produtor falhou, a guarda segue: ${err instanceof Error ? err.message : String(err)}`);
    }

    // ── P-0009 (09/12/2026) — O ESPERADO PELA GRADE ──────────────────────
    // Com o dono no regime playbook e a ponte do tweet-reel desligada, a
    // guarda cobra as vagas do dia que o produtor publica (não os 3 posts de
    // sempre), não cobra estoque de vídeo e não repõe tweet-reel. Falha na
    // leitura → a regra de sempre (a guarda nunca fica sem medir).
    let regra: RegraDaGuarda = { alvo: ALVO_POSTS_DIA, ponteDesligada: false };
    const donoDaGrade = radarOwnerId();
    if (ownerRegime() === "playbook" && donoDaGrade) {
      try {
        const contas = await db
          .select({ userId: socialAccounts.userId, parametrosMarca: socialAccounts.parametrosMarca })
          .from(socialAccounts)
          .where(and(eq(socialAccounts.userId, donoDaGrade), eq(socialAccounts.platform, "instagram"), eq(socialAccounts.isActive, true)));
        regra = regraDaGuarda(
          contas.map((c) => playbookRegimeFor(c.userId, c.parametrosMarca)),
          agoraBrt(agora).data,
          ALVO_POSTS_DIA
        );
        if (regra.ponteDesligada) {
          logger.info("daily-guard: ponte do tweet-reel desligada — o esperado é o da grade", { alvo: regra.alvo });
        }
      } catch (err) {
        logger.warn(`daily-guard: grade não lida, segue a regra de sempre: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const alvoDoDia = regra.alvo;
    const regraDoDia = { alvo: regra.alvo, pisoVideo: regra.pisoVideo };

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
    // Revisão do 1f — candidatos do usuário em montagem ('building'): viram
    // post em ~1 min e ainda não estão em publications (o fechamento os espera).
    const contarEmMontagem = async (userId: string) => {
      const r = await db
        .select({ n: raw<number>`count(*)::int` })
        .from(viralCandidates)
        .where(and(eq(viralCandidates.userId, userId), eq(viralCandidates.status, "building")));
      return r[0]?.n ?? 0;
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

    // ── Fase 14 (1f) — FECHAMENTO (20:00 de Brasília) ──────────────────
    // A última reposição do dono, a medida do dia e o aviso. A manhã já
    // varreu e replanejou, e as varreduras da tarde já repuseram o que
    // acharam; aqui sobra a última janela de pico (21h) e a conta do dia.
    if (fase === "fechamento") {
      const dono = radarOwnerId();
      // Revisão do 1f — montagens do dono de OUTRA origem em andamento às
      // 20:00 (a reposição de um "Vasculhar agora" das 19:57, um card montado
      // à mão no /radar, a varredura das 22:30 UTC atrasada na fila): elas
      // tiram a vaga da reposição do fechamento e o post delas só aparece
      // depois — medir sem esperá-las dava o falso alarme que o M-213 tinha
      // corrigido. Contadas ANTES dos posts: a montagem grava o post e só
      // depois sai de 'building'; nesta ordem a corrida só conta o post duas
      // vezes, e a espera, no pior caso, vai até o teto (sem cobrança).
      const emMontagem = dono ? await contarEmMontagem(dono) : 0;
      const postsAntes = await contarPostsDoDia();
      let tentouReposicao = false;
      let repostos = 0;
      // P-0009 — com a ponte desligada a reposição só montaria tweet-reel que
      // não sai em rede nenhuma: não dispara.
      if (dono && xTrendsOnlyFor(dono) && !regra.ponteDesligada) {
        tentouReposicao = true;
        try {
          // Só a conta do dono: o planejamento repõe o que falta no dia,
          // nas janelas que ainda não passaram (enqueue-for-active-accounts).
          const reposicao = await enqueueForActiveAccountsRunTask
            .triggerAndWait({ somenteUserId: dono })
            .unwrap();
          repostos = reposicao.enqueued;
          logger.info("daily-guard: fechamento — reposição do dono", { repostos });
        } catch (err) {
          logger.error("daily-guard: fechamento — reposição do dono falhou", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      // M-213 — a montagem grava o post 60-90 s depois do disparo: medir na
      // hora dava falso alarme. Espera os posts repostos e os das montagens
      // que já estavam em andamento aparecerem (ou 8 min) COM CHECKPOINT — o
      // run fica suspenso e não cobra.
      if (repostos + emMontagem > 0) {
        try {
          const esperado = Math.min(alvoDoDia, postsAntes + repostos + emMontagem);
          const fechou = await esperaAteQue(
            async () => (await contarPostsDoDia()) >= esperado,
            { ...ESPERA_DAS_MONTAGENS, sleep: esperaSemCobrar }
          );
          logger.info("daily-guard: espera pelas montagens", { fechou, repostos, emMontagem });
        } catch (err) {
          logger.warn("daily-guard: espera pelas montagens falhou — mede assim mesmo", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const postsDoDia = await contarPostsDoDia();
      const estoqueVideo = await contarEstoqueVideo();
      const descobertosHoje = await contarDescobertosHoje();
      const falhas = await falhasPorRede({ de, ate });
      const diag = avaliaDia({ postsDoDia, estoqueVideo, descobertosHoje, falhasPorRede: falhas, ...regraDoDia });
      logger.info("daily-guard: fechamento do dia", {
        postsDoDia,
        estoqueVideo,
        descobertosHoje,
        tentouReposicao,
        repostos,
        emMontagem,
        ...diag,
      });
      if (!guardaDeveAvisar(diag, { fase, fechamentoLigado })) {
        return {
          ok: diag.ok,
          fase,
          postsDoDia,
          estoqueVideo,
          tentouEnqueue: tentouReposicao,
          repostos,
          emMontagem,
          avisou: false,
        };
      }
      // O fechamento cobra os posts do dia e as redes; o radar seco é da manhã.
      const { subject, html } = montaAviso({
        postsDoDia,
        alvo: alvoDoDia,
        estoqueVideo,
        tentouEnqueue: tentouReposicao,
        tentouVarredura: false,
        cobraEstoque: false,
        redesQuebradas: diag.redesQuebradas,
      });
      const alerta = await registraAlerta({
        source: "daily-guard",
        severity: "warn",
        subject,
        html,
        to: await resolveAlertEmail(),
      });
      logger.warn("daily-guard: aviso registrado (fechamento)", {
        subject,
        gravado: alerta.gravado,
        entregue: alerta.entregue,
        via: alerta.via,
        erroEntrega: alerta.erro,
      });
      return {
        ok: false,
        fase,
        postsDoDia,
        estoqueVideo,
        tentouEnqueue: tentouReposicao,
        repostos,
        emMontagem,
        avisou: alerta.entregue,
        alertaId: alerta.id,
        redesQuebradas: diag.redesQuebradas.map((r) => r.platform),
      };
    }

    // ── 1. MEDE ────────────────────────────────────────────────────────
    let postsDoDia = await contarPostsDoDia();
    let estoqueVideo = await contarEstoqueVideo();
    let descobertosHoje = await contarDescobertosHoje();
    let falhas = await falhasPorRede({ de, ate });
    const antes = { postsDoDia, estoqueVideo, descobertosHoje, falhas };
    let diag = avaliaDia({ postsDoDia, estoqueVideo, descobertosHoje, falhasPorRede: falhas, ...regraDoDia });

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
        // Payload vazio: o planejamento de sempre, para todas as contas.
        await enqueueForActiveAccountsRunTask.triggerAndWait({}).unwrap();
      } catch (err) {
        logger.error("daily-guard: replanejamento falhou", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      // M-213 — o enqueue dispara os assemble-* e RETORNA (fire-and-forget,
      // ~400 ms); a linha em publications nasce 60-90 s depois. Re-medir na
      // hora dava ok:false em 16/16 dias tendo consertado 15.
      // Fase 14 (1f) — com o fechamento ligado a manhã NÃO espera: quem cobra
      // os posts é o fechamento, às 20:00, e a espera de 8 min era a maior
      // parte do custo da guarda. Com ele desligado, a manhã volta a esperar
      // o dia fechar (ou 8 min) para medir — com checkpoint, sem cobrança.
      if (!fechamentoLigado) {
        try {
          const fechou = await esperaAteQue(
            async () => (await contarPostsDoDia()) >= alvoDoDia,
            { ...ESPERA_DAS_MONTAGENS, sleep: esperaSemCobrar }
          );
          logger.info("daily-guard: espera pelas montagens", { fechou });
        } catch (err) {
          logger.warn("daily-guard: espera pelas montagens falhou — mede assim mesmo", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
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
    diag = avaliaDia({ postsDoDia, estoqueVideo, descobertosHoje, falhasPorRede: falhas, ...regraDoDia });
    logger.info("daily-guard: depois da tentativa", {
      postsDoDia,
      estoqueVideo,
      descobertosHoje,
      ...diag,
    });

    // Fase 14 (1f) — com o fechamento ligado, posts faltando de manhã não são
    // aviso: o fechamento das 20:00 mede depois da última reposição. Com ele
    // desligado a regra é a de antes (avisa se o dia não está ok).
    if (!guardaDeveAvisar(diag, { fase, fechamentoLigado })) {
      // Consertou sozinho — o dono não precisa saber. É o objetivo.
      return { ok: diag.ok, ...antes, postsDoDia, estoqueVideo, tentouEnqueue, tentouVarredura, avisou: false };
    }

    // ── 4. AVISA (só agora) ────────────────────────────────────────────
    // M-209 — registraAlerta grava SEMPRE (aparece no painel) e entrega se
    // houver canal; nunca lança. Antes, sem RESEND_API_KEY ou com 403 do
    // Resend, o aviso simplesmente sumia.
    const { subject, html } = montaAviso({
      postsDoDia,
      alvo: alvoDoDia,
      estoqueVideo,
      tentouEnqueue,
      tentouVarredura,
      // Fase 14 (1f) — os posts do dia são do fechamento, quando ligado.
      cobraPosts: !fechamentoLigado,
      // P-0009 — com a ponte desligada o estoque de vídeo não é cobrado.
      ...(regra.ponteDesligada ? { cobraEstoque: false } : {}),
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
//
// Fase 14 (1f) — e 23:00 UTC = 20:00 BRT, o FECHAMENTO: a fase sai do horário
// AGENDADO (faseDaGuardaOf), não do relógio. As duas horas cabem num schedule
// só (o plano tem 10; o projeto usa 9). Com DAILY_GUARD_CLOSING=off a das
// 23:00 retorna aqui mesmo, sem disparar a task de trabalho.
// ============================================================
export const dailyGuardTask = schedules.task({
  id: "daily-guard",
  cron: "0 11,23 * * *",
  run: async (payload) => {
    const fase = faseDaGuardaOf(payload?.timestamp);
    if (fase === "fechamento" && !envFlag("DAILY_GUARD_CLOSING", true)) {
      logger.info(
        "daily-guard: fechamento desligado (DAILY_GUARD_CLOSING=off) — nada a fazer"
      );
      return { ok: true, fase, skipped: true };
    }
    return await dailyGuardRunTask.triggerAndWait({ fase }).unwrap();
  },
});
