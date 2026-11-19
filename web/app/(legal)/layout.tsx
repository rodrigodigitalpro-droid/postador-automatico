// ============================================================
// W-55 — layout das páginas legais públicas (/privacidade e /termos).
// Fora do matcher do middleware (acesso sem login, exigido pela Meta e pela
// LGPD). Enquanto o texto for RASCUNHO, fica fora do índice (noindex) e fora
// do sitemap.
// Directive: ao aprovar o texto final, remover a faixa e o noindex e incluir
// as duas rotas em app/sitemap.ts.
// ============================================================

import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_DRAFT_NOTICE, LEGAL_ROUTES } from '@/lib/legal';

export const metadata: Metadata = {
  robots: { index: false, follow: true },
};

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div
        role="note"
        className="border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-center text-sm font-semibold text-amber-700 dark:text-amber-300"
      >
        {LEGAL_DRAFT_NOTICE}
      </div>
      <header className="border-b border-border/60">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" className="font-heading font-semibold text-foreground">
            Postador Automático
          </Link>
          <nav className="flex gap-4 text-sm text-muted-foreground">
            <Link href={LEGAL_ROUTES.privacidade} className="hover:text-foreground">
              Privacidade
            </Link>
            <Link href={LEGAL_ROUTES.termos} className="hover:text-foreground">
              Termos
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 [&_h1]:font-heading [&_h1]:text-3xl [&_h1]:font-bold [&_h2]:mt-10 [&_h2]:font-heading [&_h2]:text-xl [&_h2]:font-semibold [&_li]:mt-1.5 [&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-muted-foreground [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:text-muted-foreground">
        {children}
      </main>
    </div>
  );
}
