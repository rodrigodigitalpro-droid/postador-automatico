// src/notifications/resend.ts
//
// Envio de e-mail via REST API do Resend — compartilhado pelas tasks do
// motor (relatório semanal, watchdog de falhas, guarda diária). Sem SDK: o
// motor já tem fetch nativo e o payload é trivial.
//
// M-209 — FALLBACK DE REMETENTE. Medido em produção (14/09/2026): TODO e-mail
// do motor morria com 403 "The postadorautomatico.com domain is not verified"
// — 9 semanas de relatório semanal, 16 avisos da guarda e 6 alertas do
// watchdog, nenhum entregue. O Resend aceita o remetente SANDBOX
// (onboarding@resend.dev) sem domínio verificado, com UMA limitação: só
// entrega ao e-mail dono da conta Resend. Como o dono do produto É o dono da
// conta Resend, o fallback resolve o caso real. A verificação do domínio
// (ação do fundador, F-c) continua sendo o caminho certo; o fallback existe
// para que a falta dela nunca mais silencie o motor.

export const EMAIL_FROM =
  "Postador Automático <noreply@postadorautomatico.com>";

/** Remetente sandbox do Resend: aceito sem domínio verificado, entrega só ao dono da conta. */
export const EMAIL_FROM_SANDBOX = "Postador Automático <onboarding@resend.dev>";

/** Como o e-mail saiu: pelo remetente próprio ou pelo sandbox. */
export type EmailVia = "domain" | "sandbox";

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  from?: string;
}

/** PURA — o 403 de "domínio não verificado" é o único caso em que o sandbox ajuda. */
export function isDomainNotVerified(status: number, body: string): boolean {
  return status === 403 && /domain is not verified/i.test(body);
}

/**
 * Envia um e-mail. Lança em falha (chamador decide se é fatal).
 * Em 403 de domínio não verificado, retenta UMA vez pelo remetente sandbox.
 * Devolve por qual remetente saiu — quem grava o alerta registra isso.
 */
export async function sendEmail(
  apiKey: string,
  payload: EmailPayload,
  fetchFn: typeof fetch = fetch
): Promise<{ via: EmailVia }> {
  const attempt = async (from: string) => {
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ ...payload, from }),
    });
    const body = res.ok ? "" : await res.text().catch(() => "");
    return { ok: res.ok, status: res.status, body };
  };

  const from = payload.from ?? EMAIL_FROM;
  const first = await attempt(from);
  if (first.ok) return { via: "domain" };

  if (isDomainNotVerified(first.status, first.body) && from !== EMAIL_FROM_SANDBOX) {
    const second = await attempt(EMAIL_FROM_SANDBOX);
    if (second.ok) return { via: "sandbox" };
    throw new Error(
      `Resend respondeu ${second.status} pelo sandbox (após 403 de domínio não verificado): ${second.body.slice(0, 200)}`
    );
  }
  throw new Error(`Resend respondeu ${first.status}: ${first.body.slice(0, 200)}`);
}
