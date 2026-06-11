import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Toaster } from 'sonner';
import { auth } from '@/lib/auth';
import { ThemeToggle } from '@/components/theme-toggle';
import { SignOutButton } from '@/components/sign-out-button';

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
      {/* Sidebar placeholder — será expandido nas fases seguintes */}
      <aside className="hidden w-64 border-r bg-muted/40 p-4 md:flex md:flex-col">
        <div className="mb-8">
          <h2 className="text-lg font-semibold">Postador Automático</h2>
        </div>
        <nav className="space-y-2 text-sm">
          <Link
            href="/dashboard"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Dashboard
          </Link>
          <Link
            href="/strategy"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Estratégia
          </Link>
          <Link
            href="/calendar"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Calendário
          </Link>
          <Link
            href="/insights"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Desempenho
          </Link>
          <Link
            href="/history"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Histórico
          </Link>
          <Link
            href="/billing"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Planos
          </Link>
          <Link
            href="/settings"
            className="block rounded-md px-3 py-2 hover:bg-muted"
          >
            Configurações
          </Link>
        </nav>
        <div className="mt-auto space-y-3 pt-4">
          <p className="truncate text-xs text-muted-foreground px-3">
            {session.user.name || session.user.email}
          </p>
          <SignOutButton />
          <ThemeToggle />
        </div>
      </aside>
      {/* Main content */}
      <main className="flex-1 p-6">{children}</main>
      {/* W-06 — feedback visual de ações (sonner) */}
      <Toaster richColors position="top-right" />
    </div>
  );
}
