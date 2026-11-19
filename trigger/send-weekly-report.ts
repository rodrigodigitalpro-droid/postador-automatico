// trigger/send-weekly-report.ts
import { task, logger } from "@trigger.dev/sdk";
import { and, eq, gte, count, desc, asc, sql as raw } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  publications,
  publicationTargets,
  socialAccounts,
  linkClicks,
  users,
  followerSnapshots,
} from "../src/db/schema.js";
import {
  buildWeeklyReportData,
  renderWeeklyReportHtml,
} from "../src/reporting/weekly-report.js";
import type { FalhaRede } from "../src/orchestration/daily-guard-core.js";
import { sendEmail, EMAIL_FROM } from "../src/notifications/resend.js";
// M-209 — sent:0 com contas é FALHA (run vermelho + alerta), não sucesso.
import { registraAlerta } from "../src/notifications/alert-log.js";
import { relatorioSemanalFalhou } from "../src/notifications/alert-log-core.js";

const FROM = EMAIL_FROM;
const WINDOW_DAYS = 7;

/**
 * send-weekly-report — Relatório semanal estilo agência (v4.0 Sprint 2).
 *
 * Agendada toda SEGUNDA às 11:00 UTC (08:00 BRT). Para cada conta social
 * ATIVA: agrega as publicações dos últimos 7 dias (+ cliques no link
 * rastreável), renderiza o e-mail premium e envia via Resend (REST API —
 * sem SDK novo no motor).
 *
 * FALHA ALTA: RESEND_API_KEY ausente → throw (run vermelho no Trigger.dev),
 * nunca sucesso falso. Falha de UMA conta não derruba o lote.
 *
 * Returns: { sent, skipped, failed }
 */
// ============================================================
// M-207b — DEIXOU DE TER CRON PRÓPRIO. O plano free do Trigger permite 10
// schedules e o projeto ocupava os 10; a guarda diária seria a 11ª e o
// deploy foi RECUSADO ("You have created 10/10 schedules").
//
// A consolidação é natural, não gambiarra: este relatório rodava
// `0 11 * * 1` e a guarda roda `0 11 * * *` — MESMO horário, e a guarda é
// superconjunto (todo dia inclui segunda). Agora ela o invoca às segundas.
//
// Vantagem lateral: virando task NORMAL, o relatório passa a ser disparável
// sob demanda (API/painel), o que antes era impossível — `schedules.task`
// aceita o disparo e nunca executa (a armadilha do M-205).
// ============================================================
export const sendWeeklyReportTask = task({
  id: "send-weekly-report",
  maxDuration: 600,
  run: async () => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      throw new Error(
        "send-weekly-report: RESEND_API_KEY ausente no ambiente do motor — " +
          "relatórios semanais NÃO serão enviados. Configure no Trigger.dev."
      );
    }

    const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const periodLabel = `${formatDayMonth(since)} – ${formatDayMonth(new Date())}`;
    const dashboardUrl =
      (process.env.APP_URL ??
        process.env.NEXT_PUBLIC_APP_URL ??
        "https://postador-web.vercel.app") + "/dashboard";

    // v4.2: 1 relatório por conta INSTAGRAM (fonte do conteúdo) — conexões
    // de outras redes são destinos e não geram relatório próprio.
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram")
        )
      );

    let sent = 0;
    let skipped = 0;
    let failed = 0;

    for (const account of accounts) {
      try {
        // Dono da conta (email/name) — espelho read-only de 'user'.
        const [owner] = await db
          .select({ email: users.email, name: users.name })
          .from(users)
          .where(eq(users.id, account.userId))
          .limit(1);

        if (!owner?.email) {
          skipped++;
          logger.warn("send-weekly-report: dono sem e-mail, conta pulada", {
            socialAccountId: account.id,
          });
          continue;
        }

        // Publicações da janela.
        const rows = await db
          .select({
            status: publications.status,
            format: publications.format,
            pillar: publications.pillar,
            engagementRate: publications.engagementRate,
            reach: publications.reach,
            likes: publications.likes,
            comments: publications.comments,
            saves: publications.saves,
            // M-179 — shares ausente antes: coluna necessária para o cruzamento
            // formato × desempenho e para o cálculo da régua viral M-141
            // (saves+shares por post — sinal top do ranking do Instagram).
            shares: publications.shares,
            qualityScore: publications.qualityScore,
            // M-231 — fecho da legenda (classifyCta) e hora de publicação
            // alimentam as recomendações de CTA e de faixa de horário.
            caption: publications.caption,
            publishedAt: publications.publishedAt,
          })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              gte(publications.createdAt, since)
            )
          );

        // Sem atividade → não envia e-mail vazio.
        if (rows.length === 0) {
          skipped++;
          continue;
        }

        // Cliques na janela.
        const [clicksRow] = await db
          .select({ n: count() })
          .from(linkClicks)
          .where(
            and(
              eq(linkClicks.socialAccountId, account.id),
              gte(linkClicks.createdAt, since)
            )
          );
        const clicks = Number(clicksRow?.n ?? 0);

        // v4.5 (M-40): seguidores — snapshot mais recente vs o mais antigo
        // DENTRO da janela (delta semanal). Sem snapshots → "—" no e-mail.
        let followersNow: number | null = null;
        let newFollowers: number | null = null;
        try {
          const [latest] = await db
            .select({ followers: followerSnapshots.followers })
            .from(followerSnapshots)
            .where(eq(followerSnapshots.socialAccountId, account.id))
            .orderBy(desc(followerSnapshots.capturedDate))
            .limit(1);
          if (latest) {
            followersNow = latest.followers;
            const [oldest] = await db
              .select({ followers: followerSnapshots.followers })
              .from(followerSnapshots)
              .where(
                and(
                  eq(followerSnapshots.socialAccountId, account.id),
                  gte(followerSnapshots.createdAt, since)
                )
              )
              .orderBy(asc(followerSnapshots.capturedDate))
              .limit(1);
            if (oldest) newFollowers = latest.followers - oldest.followers;
          }
        } catch {
          // seguidores são enriquecimento — nunca derrubam o relatório
        }

        // M-231 — resumo por rede (publication_targets) da semana: mesma
        // consulta da guarda diária (M-211), na janela do relatório. A
        // publicação-mãe vira 'published' se QUALQUER rede publicou, então só
        // os alvos mostram a rede que falha calada.
        let falhasPorRede: FalhaRede[] = [];
        try {
          const redes = await db
            .select({
              platform: publicationTargets.platform,
              failed: raw<number>`count(*) filter (where ${publicationTargets.status} = 'failed')::int`,
              published: raw<number>`count(*) filter (where ${publicationTargets.status} = 'published')::int`,
            })
            .from(publicationTargets)
            .innerJoin(publications, eq(publicationTargets.publicationId, publications.id))
            .where(
              and(
                eq(publications.socialAccountId, account.id),
                gte(publications.createdAt, since)
              )
            )
            .groupBy(publicationTargets.platform);
          falhasPorRede = redes.map((r) => ({
            platform: r.platform,
            failed: r.failed ?? 0,
            published: r.published ?? 0,
            motivo: null,
          }));
        } catch {
          // recomendação de rede é enriquecimento — nunca derruba o relatório
        }

        const data = buildWeeklyReportData(rows, clicks, falhasPorRede);
        const html = renderWeeklyReportHtml({
          userName: owner.name || "tudo certo por aí",
          accountUsername: account.platformUsername,
          periodLabel,
          data,
          dashboardUrl,
          followersNow,
          newFollowers,
        });

        await sendEmail(apiKey, {
          from: FROM,
          to: owner.email,
          subject: `Seu relatório da semana — ${data.published} post(s) publicados 📬`,
          html,
        });

        sent++;
        logger.info("send-weekly-report: relatório enviado", {
          socialAccountId: account.id,
          published: data.published,
          clicks,
        });
      } catch (error) {
        failed++;
        logger.error("send-weekly-report: falha ao enviar relatório", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    logger.info("send-weekly-report: concluído", { sent, skipped, failed });

    // M-209 — 9/9 runs devolviam {sent:0, failed:1} e terminavam VERDES; o
    // watchdog só olha status de run, então 9 semanas sem relatório passaram
    // invisíveis. Agora: registra o alerta (fica no painel mesmo sem e-mail)
    // e LANÇA — o run fica vermelho e o vigia enxerga.
    if (relatorioSemanalFalhou(sent, accounts.length)) {
      await registraAlerta({
        source: "send-weekly-report",
        severity: "error",
        subject: "Relatório semanal não foi entregue",
        html: `<p>O motor tentou enviar o relatório semanal para ${accounts.length} conta(s) e nenhum e-mail saiu (falhas: ${failed}, puladas: ${skipped}).</p><p>Causa mais comum: domínio não verificado no Resend. Verifique <code>postadorautomatico.com</code> em resend.com/domains.</p>`,
      });
      throw new Error(
        `send-weekly-report: 0 de ${accounts.length} relatórios entregues (failed=${failed}, skipped=${skipped})`
      );
    }
    return { sent, skipped, failed };
  },
});

function formatDayMonth(d: Date): string {
  // dd/mm em BRT (UTC-3).
  const brt = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  const dd = String(brt.getUTCDate()).padStart(2, "0");
  const mm = String(brt.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

