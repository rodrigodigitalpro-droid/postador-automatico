import * as Sentry from '@sentry/nextjs';
import { Resend } from 'resend';
import type { NewSystemAlert } from '@/db/schema';

// ============================================================
// W-52 — Auth não derruba o app; falha de e-mail fica visível.
//
// Antes, lib/auth.ts lançava NO IMPORT se faltasse RESEND_API_KEY (qualquer
// rota que importasse `auth` caía, inclusive login com Google) e passava
// GOOGLE_CLIENT_ID! undefined ao Better Auth. As falhas de envio de
// verificação/reset só iam pro console.error — ninguém via.
// Agora: Resend LAZY (mesmo padrão de getStripe()/lib/email.ts), Google só
// entra com as duas credenciais, e a falha de envio vai pro Sentry + uma linha
// em system_alerts (source 'auth-email', userId null) — best-effort.
// Este módulo NÃO importa o banco: quem grava o alerta é injetado (testável).
// ============================================================

export const AUTH_EMAIL_FROM = 'Postador Automático <noreply@postadorautomatico.com>';

export type AuthEmailKind = 'verification' | 'reset-password';

const KIND_LABEL: Record<AuthEmailKind, string> = {
  verification: 'verificação de conta',
  'reset-password': 'redefinição de senha',
};

let _resend: Resend | null = null;

/** W-52 — cliente Resend lazy: só lança quando um envio real acontece. */
export function getAuthResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    throw new Error('RESEND_API_KEY não está configurada');
  }
  if (!_resend) {
    _resend = new Resend(key);
  }
  return _resend;
}

/** W-52 — provedor Google só quando ID e SECRET existem (senão, sem Google). */
export function googleProviderFromEnv(
  env: Record<string, string | undefined> = process.env,
): { google: { clientId: string; clientSecret: string } } | undefined {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return undefined;
  return { google: { clientId, clientSecret } };
}

export type InsertAlert = (alert: NewSystemAlert) => Promise<unknown>;

/**
 * W-52 — registra a falha de envio: console + Sentry + system_alerts.
 * Nunca lança (falha ao registrar é só logada). O e-mail do destinatário NÃO
 * vai pro alerta (linha operacional, vista por admin) — só pro console.
 */
export async function reportAuthEmailFailure(
  kind: AuthEmailKind,
  to: string,
  err: unknown,
  insertAlert: InsertAlert,
): Promise<void> {
  console.error(`[auth] Falha ao enviar e-mail de ${KIND_LABEL[kind]} para`, to, err);
  try {
    Sentry.captureException(err, { tags: { source: 'auth-email', kind } });
  } catch {
    // Sentry indisponível não pode afetar o fluxo de auth.
  }
  const message = err instanceof Error ? err.message : String(err);
  try {
    await insertAlert({
      userId: null,
      source: 'auth-email',
      severity: 'error',
      subject: `Falha no e-mail de ${KIND_LABEL[kind]}`,
      body: `O e-mail de ${KIND_LABEL[kind]} não foi enviado. Usuários podem não conseguir ${
        kind === 'verification' ? 'ativar a conta' : 'redefinir a senha'
      }.`,
      deliveredVia: null,
      error: message.slice(0, 1000),
    });
  } catch (insertErr) {
    console.error('[auth] Falha ao gravar system_alerts (auth-email)', insertErr);
  }
}

export interface AuthEmailPayload {
  to: string;
  subject: string;
  html: string;
}

/**
 * W-52 — envio fire-and-forget (NÃO await no chamador — previne timing
 * attacks). Erro síncrono (ex.: RESEND_API_KEY ausente) ou rejeição do
 * Resend caem no mesmo relatório.
 */
export function sendAuthEmail(
  kind: AuthEmailKind,
  payload: AuthEmailPayload,
  insertAlert: InsertAlert,
  getClient: () => Pick<Resend, 'emails'> = getAuthResend,
): Promise<void> {
  return Promise.resolve()
    .then(() => getClient().emails.send({ from: AUTH_EMAIL_FROM, ...payload }))
    .then((res) => {
      // O SDK do Resend devolve { error } em vez de rejeitar (ex.: 403 domínio).
      const apiErr = (res as { error?: { message?: string } | null } | undefined)?.error;
      if (apiErr) {
        throw new Error(apiErr.message ?? 'Resend recusou o envio');
      }
    })
    .catch((err) => reportAuthEmailFailure(kind, payload.to, err, insertAlert));
}
