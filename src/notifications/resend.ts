// src/notifications/resend.ts
//
// Envio de e-mail via REST API do Resend — compartilhado pelas tasks do
// motor (relatório semanal, watchdog de falhas). Sem SDK: o motor já tem
// fetch nativo e o payload é trivial.

export const EMAIL_FROM =
  "Postador Automático <noreply@postadorautomatico.com>";

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  from?: string;
}

/** Envia um e-mail. Lança em falha (chamador decide se é fatal). */
export async function sendEmail(
  apiKey: string,
  payload: EmailPayload
): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ from: payload.from ?? EMAIL_FROM, ...payload }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend respondeu ${res.status}: ${body.slice(0, 200)}`);
  }
}
