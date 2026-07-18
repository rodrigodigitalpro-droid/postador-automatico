import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import LoginClient from './login-client';

// ============================================================
// M-148 — a página de login RECONHECE sessão ativa (server-side):
// quem já está logado é levado direto pro dashboard, em vez de ver o
// formulário de novo (queixa real do fundador: "parece que as páginas
// não conversam entre si"). O form em si segue 100% client
// (login-client.tsx) — só o gate de sessão vive aqui.
// ============================================================

export default async function LoginPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user) {
    redirect('/dashboard');
  }
  return <LoginClient />;
}
