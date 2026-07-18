import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Toaster } from 'sonner';
import { auth } from '@/lib/auth';
import { isAdminEmail } from '@/lib/admin';
import { getUserAccess } from '@/lib/access';
import { AppSidebar } from '@/components/app-sidebar';

// M-148 — rotas que o usuário SUSPENSO (sem plano/trial vencido) ainda pode
// ver: reativar o pagamento e mexer na própria conta. Todo o resto redireciona
// pra /billing — suspensão IMEDIATA (o webhook do Stripe muda o status em
// segundos e este gate roda a CADA request server-side; não há como "voltar
// pelo histórico" e continuar usando).
const SUSPENDED_ALLOWED_PREFIXES = ['/billing', '/perfil'];

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Proteção autoritativa — valida sessão no banco via Better Auth
  // (complementa o middleware otimista do middleware.ts)
  const hdrs = await headers();
  const session = await auth.api.getSession({ headers: hdrs });

  if (!session?.user) {
    redirect('/login');
  }

  // M-148 — SUSPENSÃO por falta de plano: painel inteiro bloqueado, exceto
  // billing/perfil. Admin NUNCA é suspenso (operação do dono não depende do
  // Stripe). O paywall das AÇÕES (W-26) segue como segunda camada.
  if (!isAdminEmail(session.user.email)) {
    const { entitled } = await getUserAccess(session.user.id);
    if (!entitled) {
      const pathname = hdrs.get('x-pathname') ?? '';
      const allowed = SUSPENDED_ALLOWED_PREFIXES.some((p) =>
        pathname.startsWith(p)
      );
      if (!allowed) {
        redirect('/billing?suspenso=1');
      }
    }
  }

  return (
    <div className="flex min-h-screen">
      {/* Console de estúdio (Creator × Tech) */}
      <AppSidebar
        userLabel={session.user.name || session.user.email}
        userImage={session.user.image}
        isAdmin={isAdminEmail(session.user.email)}
      />
      {/* Main content */}
      <main className="min-w-0 flex-1 p-6 md:p-8">{children}</main>
      {/* W-06 — feedback visual de ações (sonner) */}
      <Toaster richColors position="top-right" />
    </div>
  );
}
