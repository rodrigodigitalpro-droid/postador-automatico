// W-27 — FONTE ÚNICA DOS ITENS DE NAVEGAÇÃO.
//
// Extraído do app-sidebar.tsx para ser compartilhado com o MobileNav (drawer
// mobile). Garante que sidebar e menu mobile NUNCA divirjam quando uma feature
// nova adiciona uma rota. Quem quiser alterar o menu altera SÓ AQUI.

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
  Radar,
  MessageCircle,
  Gauge,
} from 'lucide-react';

export type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
};

export type NavSection = {
  label: string;
  items: NavItem[];
};

export const NAV_SECTIONS: NavSection[] = [
  {
    label: 'Estúdio',
    items: [
      { href: '/dashboard', label: 'Fila de conteúdo', icon: LayoutDashboard },
      { href: '/strategy', label: 'Estratégia', icon: Target },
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

// Seção extra para admins (cosmética — a trava real é server-side em /admin).
export const NAV_SECTION_ADMIN: NavSection = {
  label: 'Interno',
  items: [
    { href: '/admin', label: 'Admin', icon: ShieldCheck },
    // P-0010 — painel do dono (só leitura, escopo da conta logada).
    { href: '/admin/dono', label: 'Painel do dono', icon: Gauge },
  ],
};

/**
 * P-0010 — regra de destaque do menu (sidebar e mobile). O item fica marcado
 * na própria rota e nas filhas, MENOS quando outro item do menu é mais
 * específico para a rota atual: em /admin/dono só "Painel do dono" acende,
 * não "Admin".
 */
export function isNavItemActive(
  pathname: string,
  href: string,
  allHrefs: readonly string[],
): boolean {
  const casa = (h: string) => pathname === h || pathname.startsWith(`${h}/`);
  if (!casa(href)) return false;
  return !allHrefs.some((outro) => outro.length > href.length && outro.startsWith(`${href}/`) && casa(outro));
}
