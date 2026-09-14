// src/notifications/alert-log-core.ts
//
// M-209 — REGRAS PURAS do log de alertas (a I/O vive em alert-log.ts).
//
// ── O QUE ISTO RESOLVE ────────────────────────────────────────────────────
// Auditoria de 14/09/2026: o dono nunca recebeu um e-mail do motor. O Resend
// rejeitava tudo com 403 e cada chamador tratava a falha do seu jeito — o
// watchdog MORRIA ao tentar avisar (run FAILED, 6/6 vezes), a guarda engolia
// (16/16 avisos perdidos) e o relatório semanal terminava VERDE com sent:0
// (9/9 semanas). Três comportamentos diferentes, o mesmo resultado: silêncio
// que não significava "tudo certo", significava "ninguém conseguiu falar".
//
// ── A REGRA ───────────────────────────────────────────────────────────────
// 1. GRAVAR primeiro (a linha em system_alerts é o alerta; o e-mail é só a
//    entrega). Sem canal de e-mail, o alerta continua existindo e aparece no
//    painel.
// 2. Entregar depois, best-effort, e registrar COMO saiu (domínio/sandbox) ou
//    POR QUE não saiu.
// 3. NUNCA lançar para o chamador — avisar não pode derrubar quem avisa (o
//    watchdog que morre ao alertar é o caso real do MOT-08).

export type AlertSeverity = "info" | "warn" | "error";

export interface AlertaInput {
  /** Quem gerou: 'watchdog' | 'daily-guard' | 'send-weekly-report' | ... */
  source: string;
  severity: AlertSeverity;
  subject: string;
  html: string;
  /** Destinatário; null = sem canal (o alerta fica só no painel). */
  to?: string | null;
  /** Dono a quem o alerta diz respeito; null = operacional. */
  userId?: string | null;
}

export interface AlertaRow {
  id: string;
  userId: string | null;
  source: string;
  severity: AlertSeverity;
  subject: string;
  body: string;
}

export interface AlertaPatch {
  deliveredVia?: string;
  deliveredAt?: Date;
  error?: string;
}

/** Dependências injetáveis — o alert-log.ts liga ao banco e ao Resend. */
export interface AlertaDeps {
  novoId: () => string;
  insert: (row: AlertaRow) => Promise<void>;
  update: (id: string, patch: AlertaPatch) => Promise<void>;
  send: (to: string, subject: string, html: string) => Promise<{ via: string }>;
  /** RESEND_API_KEY presente? Sem ela não há tentativa de entrega. */
  temChaveDeEmail: boolean;
  agora?: () => Date;
}

export interface AlertaResultado {
  id: string;
  gravado: boolean;
  entregue: boolean;
  via: string | null;
  erro: string | null;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Registra um alerta: grava SEMPRE, entrega se puder, nunca lança.
 * Cada passo é isolado — falha do banco não impede a tentativa de e-mail, e
 * falha do e-mail não impede o registro do motivo.
 */
export async function registraAlertaCom(
  input: AlertaInput,
  deps: AlertaDeps
): Promise<AlertaResultado> {
  const id = deps.novoId();
  const agora = deps.agora ?? (() => new Date());
  let gravado = false;
  try {
    await deps.insert({
      id,
      userId: input.userId ?? null,
      source: input.source,
      severity: input.severity,
      subject: input.subject,
      body: input.html,
    });
    gravado = true;
  } catch {
    // Banco indisponível: seguimos para a entrega mesmo assim.
  }

  const anota = async (patch: AlertaPatch) => {
    if (!gravado) return;
    try {
      await deps.update(id, patch);
    } catch {
      // Best-effort.
    }
  };

  if (!deps.temChaveDeEmail) {
    const erro = "sem RESEND_API_KEY no ambiente — alerta gravado, não entregue";
    await anota({ error: erro });
    return { id, gravado, entregue: false, via: null, erro };
  }
  if (!input.to) {
    const erro =
      "sem destinatário (ALERT_EMAIL ou dono no banco) — alerta gravado, não entregue";
    await anota({ error: erro });
    return { id, gravado, entregue: false, via: null, erro };
  }

  try {
    const { via } = await deps.send(input.to, input.subject, input.html);
    await anota({ deliveredVia: via, deliveredAt: agora() });
    return { id, gravado, entregue: true, via, erro: null };
  } catch (e) {
    const erro = msg(e).slice(0, 500);
    await anota({ error: erro });
    return { id, gravado, entregue: false, via: null, erro };
  }
}

/**
 * PURA — o relatório semanal falhou quando havia contas e nada saiu.
 * Caso real: 9/9 runs devolviam {sent:0, failed:1} e terminavam COMPLETED —
 * invisíveis para o watchdog, que só olha status de run.
 */
export function relatorioSemanalFalhou(sent: number, totalContas: number): boolean {
  return totalContas > 0 && sent === 0;
}
