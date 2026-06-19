import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Toaster } from 'sonner';
import { auth } from '@/lib/auth';
import { isAdminEmail } from '@/lib/admin';
import { AppSidebar } from '@/components/app-sidebar';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Proteção autoritativa — valida sessão no banco via Better Auth
  // (complementa o middleware otimista do middleware.ts)
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user) {
    redirect('/login');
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
