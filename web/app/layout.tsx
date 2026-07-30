import { ThemeProvider } from 'next-themes';
import type { Metadata, Viewport } from 'next';
import { Inter, Space_Grotesk } from 'next/font/google';
import './globals.css';

// Tipografia ÚNICA do produto (W-25 — LP + painel na mesma identidade):
// Space Grotesk (display geométrica tech) p/ títulos + Inter (sans de
// dashboard, recursos 'cv05'/'ss01') p/ corpo. Expostas como CSS vars
// consumidas em globals.css.
const fontHeading = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-heading',
  display: 'swap',
  weight: ['500', '600', '700'],
});

const fontSans = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Postador Automático — seu estrategista digital automatizado',
  // D1 (M-108) — HONESTIDADE: publicação automática só nas redes com API oficial
  // liberada (Instagram, Threads, YouTube Shorts). TikTok e LinkedIn não entram na
  // promessa aqui (aguardando aprovação das APIs oficiais).
  description:
    'Um estrategista com IA que estuda sua marca, pesquisa o que está em alta agora e transforma isso em conteúdo pronto e publicado no Instagram, Threads e YouTube Shorts. Da estratégia ao post publicado — você decide o quanto quer participar.',
  // W-27 — PWA: ícone Apple Touch (180x180) para "Adicionar à tela de início" no iOS.
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Postador',
  },
  icons: {
    apple: '/icons/apple-touch-icon.png',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

// W-27 — viewport e themeColor exportados via `viewport` (Next 15).
// ATENÇÃO: em Next 15 themeColor pertence ao Viewport, NÃO ao Metadata.
// Colocar themeColor dentro de `metadata` gera warning no build.
export const viewport: Viewport = {
  // theme_color: ciano Nebula (--brand) — hex do oklch(0.797 0.134 211.5).
  themeColor: '#22d3cb',
  width: 'device-width',
  initialScale: 1,
  // Evita zoom automático no iOS ao focar inputs (padrão UX mobile).
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${fontHeading.variable} ${fontSans.variable}`}
    >
      <body className="min-h-screen bg-background font-sans antialiased">
        {/* Produto dark-only "Nebula" (W-25): forcedTheme garante .dark sempre
            aplicado (tokens Nebula + variantes dark: coerentes). */}
        <ThemeProvider
          attribute="class"
          forcedTheme="dark"
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
