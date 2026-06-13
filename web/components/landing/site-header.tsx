'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// ============================================================
// SiteHeader — header fixo translúcido da LP premium (W-23).
// Logo em gradiente ciano→violeta, navegação âncora, CTAs.
// Sem theme toggle (a LP é dark premium fixa). Ganha painel
// translúcido com blur + borda ao rolar. Tokens semânticos do
// escopo .lp-premium cuidam das cores.
// ============================================================

const NAV = [
  { href: '#recursos', label: 'Recursos' },
  { href: '#como-funciona', label: 'Como funciona' },
  { href: '#planos', label: 'Planos' },
  { href: '#faq', label: 'FAQ' },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-50 transition-all duration-300',
        scrolled
          ? 'border-b border-border/60 bg-background/80 shadow-sm shadow-black/20 backdrop-blur-xl supports-[backdrop-filter]:bg-background/65'
          : 'border-b border-transparent bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="group flex items-center gap-2 font-heading text-base font-bold tracking-tight text-foreground"
        >
          <span className="relative flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-iris text-brand-foreground shadow-[0_0_18px_-4px_var(--brand)] transition-transform group-hover:scale-105">
            <Zap className="size-4" strokeWidth={2.5} />
          </span>
          <span>
            Postador<span className="text-gradient-brand"> Automático</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <Button
            render={<Link href="/login" />}
            variant="ghost"
            size="sm"
            className="hidden text-muted-foreground hover:text-foreground sm:inline-flex"
          >
            Entrar
          </Button>
          <Button
            render={<Link href="/register" />}
            size="sm"
            className="cta-gradient rounded-full font-semibold shadow-sm shadow-brand/25"
          >
            Começar grátis
          </Button>
        </div>
      </div>
    </header>
  );
}
