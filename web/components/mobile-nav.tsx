'use client';

// W-27 — MENU DE NAVEGAÇÃO MOBILE.
//
// Drawer lateral (slide-in da esquerda) que expõe exatamente os mesmos itens
// do AppSidebar. Visível apenas em <md (o sidebar desktop continua em md+).
//
// IMPLEMENTAÇÃO SEM DEPENDÊNCIA NOVA: usa only CSS + tokens Nebula já existentes.
// Padrão de acessibilidade: role="dialog", aria-modal, aria-label, foco preso no
// drawer enquanto aberto, fecha com Escape e clique no overlay.

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X, Zap } from 'lucide-react';
import { NAV_SECTIONS, NAV_SECTION_ADMIN, isNavItemActive } from '@/components/nav-sections';
import { SignOutButton } from '@/components/sign-out-button';

interface MobileNavProps {
  userLabel: string;
  userImage?: string | null;
  isAdmin?: boolean;
}

export function MobileNav({ userLabel, userImage, isAdmin }: MobileNavProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const drawerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const initial = (userLabel.trim()[0] ?? '?').toUpperCase();

  const sections = isAdmin
    ? [...NAV_SECTIONS, NAV_SECTION_ADMIN]
    : NAV_SECTIONS;
  // P-0010 — todos os hrefs do menu, para a regra de destaque (o mais específico vence).
  const allHrefs = sections.flatMap((s) => s.items.map((i) => i.href));

  // Fecha ao navegar para outra rota.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Fecha com Escape.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Prende o scroll do body enquanto o drawer está aberto.
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  // Foco no primeiro item do drawer ao abrir (acessibilidade).
  useEffect(() => {
    if (open && drawerRef.current) {
      const firstFocusable = drawerRef.current.querySelector<HTMLElement>(
        'a, button, [tabindex]:not([tabindex="-1"])',
      );
      firstFocusable?.focus();
    }
  }, [open]);

  const handleOverlayClick = useCallback(() => {
    setOpen(false);
  }, []);

  return (
    // Bloco visível APENAS em telas menores que md (768px).
    <div className="md:hidden">
      {/* Botão hambúrguer — fixo no topo esquerdo do header mobile */}
      <button
        ref={triggerRef}
        aria-label="Abrir menu de navegação"
        aria-expanded={open}
        aria-controls="mobile-nav-drawer"
        onClick={() => setOpen(true)}
        className="flex h-11 w-11 items-center justify-center rounded-lg text-foreground/80 hover:bg-muted/60 active:bg-muted transition-colors"
      >
        <Menu className="size-5" aria-hidden />
      </button>

      {/* Overlay escuro atrás do drawer */}
      {open && (
        <div
          aria-hidden="true"
          onClick={handleOverlayClick}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
          style={{ animation: 'mobile-nav-fade-in 0.2s ease both' }}
        />
      )}

      {/* Drawer lateral */}
      <div
        id="mobile-nav-drawer"
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Menu de navegação"
        // Quando fechado: fora da tela mas ainda no DOM (aria-hidden desnecessário
        // porque o foco nunca entra nele fechado pelo overflow/transform).
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-sidebar text-sidebar-foreground shadow-2xl transition-transform duration-300 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Cabeçalho do drawer */}
        <div className="flex items-center justify-between px-5 pb-5 pt-5 border-b border-sidebar-border">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-iris shadow-[0_0_18px_-4px_var(--brand)]">
              <Zap className="size-5 text-sidebar-primary-foreground" strokeWidth={2.5} />
            </span>
            <span className="leading-tight">
              <span className="block font-heading text-base font-bold text-sidebar-accent-foreground">
                Postador
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.22em] text-sidebar-primary">
                Creator Studio
              </span>
            </span>
          </div>
          <button
            aria-label="Fechar menu"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground transition-colors"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>

        {/* Links de navegação */}
        <nav
          className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
          aria-label="Navegação principal"
        >
          {sections.map((section) => (
            <div key={section.label}>
              <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-sidebar-foreground/45">
                {section.label}
              </p>
              <ul className="space-y-0.5">
                {section.items.map(({ href, label, icon: Icon }) => {
                  const active =
                    isNavItemActive(pathname, href, allHrefs);
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        // Área de toque mínima de 44px (W-27 acessibilidade mobile).
                        className={`group relative flex min-h-[44px] items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${
                          active
                            ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                            : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground'
                        }`}
                      >
                        {/* Indicador de rota ativa (mesmo padrão da sidebar desktop) */}
                        <span
                          className={`absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-sidebar-primary transition-opacity ${
                            active ? 'opacity-100' : 'opacity-0'
                          }`}
                        />
                        <Icon
                          className={`size-4 shrink-0 transition-colors ${
                            active
                              ? 'text-sidebar-primary'
                              : 'text-sidebar-foreground/55 group-hover:text-sidebar-foreground/80'
                          }`}
                          aria-hidden
                        />
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Rodapé: usuário + sign-out */}
        <div className="space-y-3 border-t border-sidebar-border px-4 py-4">
          <div className="flex items-center gap-2.5 px-1">
            {userImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={userImage}
                alt=""
                className="size-7 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand to-iris text-[11px] font-bold text-sidebar-primary-foreground">
                {initial}
              </span>
            )}
            <p className="truncate text-xs text-sidebar-foreground/70">
              {userLabel}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SignOutButton />
          </div>
        </div>
      </div>
    </div>
  );
}
