import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Toaster } from 'sonner';
import { isAdminEmail } from '@/lib/admin';
import { hasActiveAccess } from '@/lib/access';
// W-59 — sessão/assinatura memoizadas por request (a página reaproveita).
import { getSessionCached, getSubscriptionCached } from '@/lib/session';
import { AppSidebar } from '@/components/app-sidebar';
// W-27 — menu hambúrguer mobile (visível apenas em <md).
import { MobileNav } from '@/components/mobile-nav';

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
  const session = await getSessionCached();

  if (!session?.user) {
    redirect('/login');
  }

  // M-148 — SUSPENSÃO por falta de plano: painel inteiro bloqueado, exceto
  // billing/perfil. Admin NUNCA é suspenso (operação do dono não depende do
  // Stripe). O paywall das AÇÕES (W-26) segue como segunda camada.
  if (!isAdminEmail(session.user.email)) {
    const entitled = hasActiveAccess(
      await getSubscriptionCached(session.user.id)
    );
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

  const userLabel = session.user.name || session.user.email;
  const userImage = session.user.image;
  const isAdmin = isAdminEmail(session.user.email);

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* Console de estúdio desktop (Creator × Tech) — oculto em mobile */}
      <AppSidebar
        userLabel={userLabel}
        userImage={userImage}
        isAdmin={isAdmin}
      />

      {/* W-27 — coluna principal: header mobile (hambúrguer) + conteúdo */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header mobile: visível APENAS em <md. Em desktop a sidebar já tem a marca. */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background px-4 md:hidden">
          <MobileNav
            userLabel={userLabel}
            userImage={userImage}
            isAdmin={isAdmin}
          />
          {/* Nome da marca no centro do header mobile */}
          <span className="font-heading text-sm font-bold text-foreground">
            Postador
          </span>
        </header>

        {/* Conteúdo das páginas */}
        <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
      </div>

      {/* W-06 — feedback visual de ações (sonner) */}
      <Toaster richColors position="top-right" />
    </div>
  );
}
