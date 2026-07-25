'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Target,
  CalendarDays,
  Clapperboard,
  BarChart3,
  History,
  CreditCard,
  Settings,
  UserRound,
  ShieldCheck,
  Zap,
  Radar,
  MessageCircle,
} from 'lucide-react';
import { SignOutButton } from '@/components/sign-out-button';

// ============================================================
// APP SIDEBAR — "console de estúdio" (visão Creator × Tech)
// Rail em petróleo profundo sempre-escuro (tokens --sidebar-*), lime spark
// nos estados ativos, seções com eyebrows de estúdio. O contraste com o
// conteúdo em pergaminho é a assinatura visual do produto.
// ============================================================

const SECTIONS: Array<{
  label: string;
  items: Array<{ href: string; label: string; icon: typeof LayoutDashboard }>;
}> = [
  {
    label: 'Estúdio',
    items: [
      { href: '/dashboard', label: 'Fila de conteúdo', icon: LayoutDashboard },
      { href: '/strategy', label: 'Estratégia', icon: Target },
      // M-111 — Radar de virais: vitrine de curadoria (visível pra todos; a
      // página mostra empty-state honesto pra quem ainda não tem o radar ligado).
      { href: '/radar', label: 'Radar', icon: Radar },
      { href: '/roteiros', label: 'Roteiros', icon: Clapperboard },
      { href: '/calendar', label: 'Calendário', icon: CalendarDays },
    ],
  },
  {
    label: 'Crescimento',
    items: [
      { href: '/insights', label: 'Desempenho', icon: BarChart3 },
      { href: '/history', label: 'Histórico', icon: History },
      // M-182 — Pauta de comentários: rotina diária de engajamento ativo.
      // Posts em alta do nicho + rascunho pronto → fundador comenta manualmente.
      { href: '/engajar', label: 'Pauta de comentários', icon: MessageCircle },
    ],
  },
  {
    label: 'Conta',
    items: [
      { href: '/perfil', label: 'Perfil', icon: UserRound },
      { href: '/billing', label: 'Planos', icon: CreditCard },
      { href: '/settings', label: 'Configurações', icon: Settings },
    ],
  },
];

interface AppSidebarProps {
  /** Nome ou e-mail exibido no rodapé do rail. */
  userLabel: string;
  /** URL da foto de perfil (users.image); ausente = mostra monograma. */
  userImage?: string | null;
  /**
   * Renderiza o link "Admin" — APENAS cosmético. A trava real é o
   * requireAdmin() na rota /admin (allowlist de env, server-only).
   */
  isAdmin?: boolean;
}

export function AppSidebar({ userLabel, userImage, isAdmin }: AppSidebarProps) {
  const pathname = usePathname();
  const initial = (userLabel.trim()[0] ?? '?').toUpperCase();

  // Seções fixas + (cosmético) seção Interno só para admins.
  const sections = isAdmin
    ? [
        ...SECTIONS,
        {
          label: 'Interno',
          items: [{ href: '/admin', label: 'Admin', icon: ShieldCheck }],
        },
      ]
    : SECTIONS;

  return (
    <aside className="hidden w-64 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex md:flex-col">
      {/* Marca do estúdio */}
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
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

      {/* Navegação por seções */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3">
        {sections.map((section) => (
          <div key={section.label}>
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-sidebar-foreground/45">
              {section.label}
            </p>
            <ul className="space-y-0.5">
              {section.items.map(({ href, label, icon: Icon }) => {
                const active =
                  pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={`group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                        active
                          ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                          : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground'
                      }`}
                    >
                      {/* Indicador lime do item ativo */}
                      <span
                        className={`absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-sidebar-primary transition-opacity ${
                          active ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                      <Icon
                        className={`size-4 transition-colors ${
                          active
                            ? 'text-sidebar-primary'
                            : 'text-sidebar-foreground/55 group-hover:text-sidebar-foreground/80'
                        }`}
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

      {/* Rodapé: usuário + ações */}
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
          <p className="truncate text-xs text-sidebar-foreground/70">{userLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          <SignOutButton />
        </div>
      </div>
    </aside>
  );
}
