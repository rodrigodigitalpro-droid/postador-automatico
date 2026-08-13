// trigger/watchdog.ts
import { schedules, logger, runs } from "@trigger.dev/sdk";
import { asc, eq } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { users, viralCandidates } from "../src/db/schema.js";
import { sendEmail } from "../src/notifications/resend.js";

/** Janela de varredura. Cron 30min + janela 40min = sobreposição proposital
 *  (preferimos alerta duplicado a falha não-alertada). */
const SCAN_WINDOW = "40m";
const FAILURE_STATUSES = new Set(["FAILED", "CRASHED", "TIMED_OUT", "EXPIRED"]);

/**
 * AUD-F9 — agrupa as falhas por taskIdentifier. PURA e testável.
 *
 * PORQUÊ: o alerta antigo só dizia "N runs falharam" — pra saber QUAL task quebrou
 * era preciso abrir o painel do Trigger. Agrupar por task ("generate-content: 4,
 * publish-approved: 1") já entrega o diagnóstico no próprio e-mail: dá pra ver na
 * hora se é uma task específica pifando ou uma pane geral. Ordena por contagem
 * desc (a mais barulhenta primeiro) e, no empate, por nome (saída estável).
 */
export function breakdownByTask(
  failures: Array<{ task: string }>
): Array<{ task: string; count: number }> {
  const counts = new Map<string, number>();
  for (const f of failures) {
    counts.set(f.task, (counts.get(f.task) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([task, count]) => ({ task, count }))
    .sort((a, b) => b.count - a.count || a.task.localeCompare(b.task));
}

/** AUD-F9 — breakdown em texto de uma linha ("task-a: 4, task-b: 1"). PURA. */
export function formatBreakdown(failures: Array<{ task: string }>): string {
  return breakdownByTask(failures)
    .map((b) => `${b.task}: ${b.count}`)
    .join(", ");
}

/**
 * watchdog — Vigia de produção (I-02 + I-04 em docs/MELHORIAS.md).
 *
 * A cada 30 min:
 *   1. Lista os runs recentes do próprio projeto no Trigger.dev e separa os
 *      que terminaram em falha (FAILED/CRASHED/TIMED_OUT/EXPIRED).
 *   2. Pinga GET /api/health do web em produção.
 *   3. Se houver falha em qualquer frente → e-mail imediato ao operador.
 *
 * Destinatário: ALERT_EMAIL (env) ou, na ausência, o e-mail do usuário mais
 * antigo do banco (o fundador). RESEND_API_KEY ausente → throw (run vermelho
 * — o vigia nunca falha em silêncio).
 *
 * Auto-exclusão: runs do próprio watchdog não geram alerta (evita loop de
 * e-mail caso o envio falhe e o run fique vermelho).
 *
 * Limite: o watchdog roda DENTRO do Trigger.dev — se o projeto inteiro parar
 * de agendar, ele também para. Cobertura externa adicional é o item F-7
 * (monitor de uptime apontando para /api/health).
 *
 * Returns: { failedRuns, healthOk, alerted }
 */
export const watchdogTask = schedules.task({
  id: "watchdog",
  cron: "*/30 * * * *",
  run: async () => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      throw new Error(
        "watchdog: RESEND_API_KEY ausente — alertas de produção NÃO serão enviados. Configure no Trigger.dev."
      );
    }

    // ── 1. Runs com falha na janela ──
    const failures: Array<{ task: string; status: string; id: string }> = [];
    try {
      const page = await runs.list({ period: SCAN_WINDOW, limit: 100 });
      for (const r of page.data) {
        if (r.taskIdentifier === "watchdog") continue; // auto-exclusão
        if (FAILURE_STATUSES.has(String(r.status))) {
          failures.push({
            task: r.taskIdentifier ?? "?",
            status: String(r.status),
            id: r.id,
          });
        }
      }
    } catch (err) {
      // Falha ao consultar a API de runs é, ela própria, alertável.
      failures.push({
        task: "(api de runs indisponível)",
        status: err instanceof Error ? err.message.slice(0, 120) : "erro",
        id: "-",
      });
    }

    // ── 1.5 M-130 — solta candidatos do radar PRESOS em 'building' ──
    // Um crash duro (caso real: TASK_PROCESS_OOM_KILLED na montagem do
    // tweet-reel) mata o processo ANTES do catch marcar 'failed' — o candidato
    // fica em 'building' pra sempre e o card congela em "montando". Sinal
    // PRECISO de órfão: existe candidato 'building' mas NENHUM run de
    // assemble-tweet-reel ativo nas últimas 2h (discovered_at não serve de
    // idade — marca a DESCOBERTA, não o início da montagem). Com montagem
    // ativa, pula o ciclo inteiro (não arriscar soltar montagem legítima).
    try {
      const assembleRuns = await runs.list({
        taskIdentifier: "assemble-tweet-reel",
        period: "2h",
        limit: 50,
      });
      const assemblyActive = assembleRuns.data.some((r) =>
        ["EXECUTING", "QUEUED", "REATTEMPTING", "WAITING_FOR_DEPLOY", "DELAYED"].includes(
          String(r.status)
        )
      );
      if (!assemblyActive) {
        const released = await db
          .update(viralCandidates)
          .set({ status: "new" })
          .where(eq(viralCandidates.status, "building"))
          .returning({ id: viralCandidates.id });
        if (released.length > 0) {
          logger.warn(
            "watchdog: candidatos do radar órfãos em 'building' SOLTOS (crash na montagem)",
            { released: released.map((r) => r.id) }
          );
        }
      }
    } catch (err) {
      logger.warn("watchdog: release de candidatos presos falhou (segue)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── 2. Health do web em produção ──
    const appUrl =
      process.env.APP_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      "https://postador-web.vercel.app";
    let healthOk = false;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(`${appUrl}/api/health`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      healthOk = res.ok;
    } catch {
      healthOk = false;
    }

    const hasProblem = failures.length > 0 || !healthOk;
    let alerted = false;

    if (hasProblem) {
      const to = await resolveAlertEmail();
      if (!to) {
        throw new Error(
          "watchdog: problema detectado mas sem destinatário (defina ALERT_EMAIL ou cadastre um usuário)."
        );
      }

      const lines: string[] = [];
      if (failures.length > 0) {
        lines.push(`<p><strong>${failures.length} run(s) com falha</strong> nos últimos ${SCAN_WINDOW}:</p>`);
        // AUD-F9 — breakdown POR TASK primeiro: diz QUAL task falha, sem abrir o
        // painel ("generate-content: 4, publish-approved: 1"). O detalhamento
        // (status + id) fica logo abaixo pra investigação.
        const perTask = breakdownByTask(failures);
        lines.push("<p><strong>Por task:</strong></p>");
        lines.push("<ul>");
        for (const b of perTask) {
          lines.push(`<li><code>${b.task}</code>: ${b.count}</li>`);
        }
        lines.push("</ul>");
        lines.push("<p><strong>Runs:</strong></p>");
        lines.push("<ul>");
        for (const f of failures.slice(0, 10)) {
          lines.push(`<li><code>${f.task}</code> — ${f.status} (${f.id})</li>`);
        }
        if (failures.length > 10) lines.push(`<li>… e mais ${failures.length - 10}</li>`);
        lines.push("</ul>");
      }
      if (!healthOk) {
        lines.push(`<p><strong>⚠️ /api/health do painel não respondeu OK</strong> (${appUrl}).</p>`);
      }
      lines.push(
        `<p>Painel do motor: <a href="https://cloud.trigger.dev">cloud.trigger.dev</a></p>`
      );

      await sendEmail(apiKey, {
        to,
        subject: `🚨 Postador: ${failures.length > 0 ? `${failures.length} falha(s) no motor` : "painel fora do ar"}`,
        html: `<div style="font-family:sans-serif;font-size:14px;color:#111">${lines.join("\n")}</div>`,
      });
      alerted = true;
      logger.error("watchdog: ALERTA enviado", {
        failedRuns: failures.length,
        // AUD-F9 — breakdown por task também no log estruturado do run.
        breakdown: failures.length > 0 ? formatBreakdown(failures) : "",
        healthOk,
        to: "(oculto)",
      });
    } else {
      logger.info("watchdog: tudo saudável", { healthOk });
    }

    return { failedRuns: failures.length, healthOk, alerted };
  },
});

/**
 * ALERT_EMAIL (env) ou o e-mail do usuário mais antigo (fundador).
 *
 * EXPORTADA desde o M-207: a guarda diária precisa do MESMO destinatário, e
 * duplicar a regra criaria duas verdades — a segunda inevitavelmente lendo
 * um env diferente e ficando muda. (Foi o que quase aconteceu: a 1ª versão
 * do daily-guard lia WATCHDOG_ALERT_EMAIL, que não existe no .env, e teria
 * nascido sem conseguir avisar ninguém.)
 */
export async function resolveAlertEmail(): Promise<string | null> {
  const fromEnv = process.env.ALERT_EMAIL;
  if (fromEnv && fromEnv.includes("@")) return fromEnv;
  try {
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .orderBy(asc(users.id))
      .limit(1);
    return rows[0]?.email ?? null;
  } catch {
    return null;
  }
}
