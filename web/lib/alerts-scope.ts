import { isAdminEmail } from '@/lib/admin';

// ============================================================
// W-45 — escopo dos alertas do motor no dashboard.
//
// system_alerts com user_id NULL são OPERACIONAIS (motor inteiro: vigia,
// guarda diária, falhas de entrega). Antes, o dashboard mostrava esses
// alertas — e o campo `error` cru (resposta de provedor, motivo técnico) —
// a QUALQUER usuário logado: vazamento entre clientes. Agora só quem está na
// allowlist ADMIN_EMAILS (W-42) vê os operacionais e o detalhe do erro.
// ============================================================

/** O usuário pode ver alertas operacionais (user_id null) e o `error` cru? */
export function canSeeOperationalAlerts(email?: string | null): boolean {
  return isAdminEmail(email);
}

/** W-45 — para não-admin, o detalhe técnico do erro não sai do servidor. */
export function redactAlertError<T extends { error: string | null }>(
  alert: T,
  canSeeOperational: boolean,
): T {
  return canSeeOperational ? alert : { ...alert, error: null };
}
