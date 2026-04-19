import { ThemeToggle } from '@/components/theme-toggle';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen">
      {/* Sidebar placeholder — será expandido nas fases seguintes */}
      <aside className="hidden w-64 border-r bg-muted/40 p-4 md:block">
        <div className="mb-8">
          <h2 className="text-lg font-semibold">Postador Automático</h2>
        </div>
        <nav className="space-y-2 text-sm">
          <a href="/dashboard" className="block rounded-md px-3 py-2 hover:bg-muted">
            Dashboard
          </a>
        </nav>
        <div className="mt-auto pt-4">
          <ThemeToggle />
        </div>
      </aside>
      {/* Main content */}
      <main className="flex-1 p-6">
        {children}
      </main>
    </div>
  );
}
