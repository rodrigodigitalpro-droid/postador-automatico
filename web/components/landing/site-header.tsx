'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { cn } from '@/lib/utils';

// ============================================================
// SiteHeader — header fixo translúcido (blur) com logo, navegação
// âncora, theme toggle e CTAs. Ganha sombra/contraste ao rolar
// via IntersectionObserver leve (sem libs).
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

  // No topo (sobre o hero cinematográfico escuro), o header usa
  // tratamento claro (light-on-dark) para legibilidade; ao rolar,
  // assume o painel translúcido com tokens semânticos normais.
  const onHero = !scrolled;

  return (
    <header
      className={cn(
        'sticky top-0 z-50 transition-all duration-300',
        scrolled
          ? 'border-b border-border/60 bg-background/80 shadow-sm shadow-foreground/5 backdrop-blur-xl supports-[backdrop-filter]:bg-background/65'
          : 'border-b border-transparent bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className={cn(
            'group flex items-center gap-2 font-heading text-base font-semibold tracking-tight transition-colors',
            onHero && 'text-[oklch(0.98_0.01_150)]',
          )}
        >
          <span className="relative flex size-8 items-center justify-center rounded-xl bg-gradient-to-tr from-brand to-iris text-brand-foreground shadow-sm shadow-brand/30 transition-transform group-hover:scale-105">
            <Sparkles className="size-4" />
          </span>
          <span>
            Postador<span className="text-brand"> Automático</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={cn(
                'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                onHero
                  ? 'text-[oklch(0.92_0.015_160)] hover:bg-[oklch(0.98_0.01_150)]/10 hover:text-[oklch(0.98_0.01_150)]'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          <Button
            render={<Link href="/login" />}
            variant="ghost"
            size="sm"
            className={cn(
              'hidden sm:inline-flex',
              onHero && 'text-[oklch(0.94_0.015_160)] hover:bg-[oklch(0.98_0.01_150)]/10 hover:text-[oklch(0.98_0.01_150)]',
            )}
          >
            Entrar
          </Button>
          <Button
            render={<Link href="/register" />}
            size="sm"
            className="bg-brand font-semibold text-brand-foreground shadow-sm shadow-brand/25 hover:bg-brand/90"
          >
            Começar grátis
          </Button>
        </div>
      </div>
    </header>
  );
}
