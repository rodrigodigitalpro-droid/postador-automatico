'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Menu, X, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// ============================================================
// SiteHeader — header da LP premium (W-24).
//   Integrado ao hero no topo; ganha painel translúcido + borda ao rolar.
//   Scrollspy destaca a seção ativa (underline animado). Menu mobile com
//   abertura suave. Sem theme toggle (LP é dark fixo). CTAs preservados.
// ============================================================

const NAV = [
  { href: '#recursos', label: 'Recursos', id: 'recursos' },
  { href: '#como-funciona', label: 'Como funciona', id: 'como-funciona' },
  { href: '#planos', label: 'Planos', id: 'planos' },
  { href: '#faq', label: 'FAQ', id: 'faq' },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Scrollspy: destaca a seção mais visível.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const sections = NAV.map((n) => document.getElementById(n.id)).filter(Boolean) as HTMLElement[];
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: '-45% 0px -45% 0px', threshold: [0, 0.25, 0.5] },
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-50 transition-all duration-300',
        scrolled || open
          ? 'border-b border-border/60 bg-background/85 shadow-sm shadow-black/20 backdrop-blur-lg supports-[backdrop-filter]:bg-background/70'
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
              data-active={active === item.id}
              className="link-underline rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground"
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
          {/* botão do menu mobile */}
          <button
            type="button"
            aria-label={open ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex size-9 items-center justify-center rounded-lg border border-border/70 text-foreground md:hidden"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>

      {/* painel mobile (abertura suave) */}
      {open && (
        <div className="lp-mobile-menu border-t border-border/60 bg-background/95 px-4 pb-4 pt-2 backdrop-blur-lg md:hidden">
          <nav className="flex flex-col">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                data-active={active === item.id}
                className="rounded-lg px-2 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-brand"
              >
                {item.label}
              </a>
            ))}
            <Link
              href="/login"
              onClick={() => setOpen(false)}
              className="rounded-lg px-2 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              Entrar
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
