// src/notifications/alert-log.ts
//
// M-209 — I/O do log de alertas: liga registraAlertaCom (puro) ao banco
// (system_alerts) e ao Resend. Regras e porquês em alert-log-core.ts.
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { systemAlerts, users } from "../db/schema.js";
import { sendEmail } from "./resend.js";
import {
  registraAlertaCom,
  type AlertaInput,
  type AlertaResultado,
} from "./alert-log-core.js";

export type { AlertaInput, AlertaResultado, AlertSeverity } from "./alert-log-core.js";

/**
 * ALERT_EMAIL (env) ou o e-mail do usuário mais antigo (fundador).
 *
 * Morava em trigger/watchdog.ts (exportada desde o M-207 para a guarda usar
 * o MESMO destinatário). Veio para cá porque src/ não pode importar de
 * trigger/; o watchdog re-exporta para não quebrar quem importava de lá.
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

/**
 * Registra um alerta em system_alerts e tenta entregar por e-mail.
 * NUNCA lança. Se `to` não vier, resolve o destinatário padrão.
 */
export async function registraAlerta(input: AlertaInput): Promise<AlertaResultado> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = input.to === undefined ? await resolveAlertEmail() : input.to;
  return registraAlertaCom(
    { ...input, to },
    {
      novoId: randomUUID,
      insert: async (row) => {
        await db.insert(systemAlerts).values(row);
      },
      update: async (id, patch) => {
        await db.update(systemAlerts).set(patch).where(eq(systemAlerts.id, id));
      },
      send: async (dest, subject, html) =>
        sendEmail(apiKey ?? "", { to: dest, subject, html }),
      temChaveDeEmail: Boolean(apiKey),
    }
  );
}
