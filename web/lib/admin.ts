import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';

// ============================================================
// W-42 — RBAC DE ADMIN (somente leitura) por ALLOWLIST DE ENV
//
// DECISÃO TRAVADA: admin = allowlist de e-mails em `ADMIN_EMAILS`
// (separados por vírgula), checada SÓ no servidor. NÃO há coluna `role`
// no banco. A allowlist é a ÚNICA fonte de verdade do privilégio.
//
// A trava real é `requireAdmin()` — chamada ANTES de qualquer query de
// dados de outros usuários, tanto na rota /admin quanto em futuras actions
// admin. A visibilidade do link "Admin" no sidebar é apenas cosmética.
// ============================================================

/**
 * O e-mail informado está na allowlist `ADMIN_EMAILS`?
 *
 * Comparação case-insensitive: trim + lowercase nos DOIS lados (allowlist e
 * e-mail), ignorando entradas vazias. Sem `ADMIN_EMAILS` definido (ou vazio),
 * ninguém é admin — fail-closed.
 */
export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const target = email.trim().toLowerCase();
  if (!target) return false;
  const raw = process.env.ADMIN_EMAILS;
  if (!raw) return false;
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0)
    .includes(target);
}

/**
 * Trava autoritativa de admin (server-only).
 *
 * Lê a sessão via Better Auth e, se o e-mail NÃO estiver na allowlist,
 * redireciona para /dashboard — SEM revelar que a rota /admin existe (não
 * lança 403 nem mostra mensagem). Retorna a sessão para reúso na rota.
 *
 * DEVE ser chamada ANTES de qualquer query de dados de outros usuários.
 */
export async function requireAdmin() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    redirect('/login');
  }
  if (!isAdminEmail(session.user.email)) {
    // Não-admin: redireciona para o painel comum, sem revelar a rota.
    redirect('/dashboard');
  }
  return session;
}
