import { ThemeProvider } from 'next-themes';
import type { Metadata, Viewport } from 'next';
import { Inter, Space_Grotesk } from 'next/font/google';
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from '@/lib/seo';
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
  // W-54 — SEO técnico: metadataBase resolve URLs relativas (OG, canonical)
  // a partir de NEXT_PUBLIC_APP_URL, com fallback seguro em lib/seo.ts.
  metadataBase: new URL(siteUrl()),
  title: {
    default: 'Postador Automático — seu estrategista digital automatizado',
    template: '%s · Postador Automático',
  },
  // D1 (M-108) — HONESTIDADE: publicação automática só nas redes com API oficial
  // liberada (Instagram, Threads, YouTube Shorts). TikTok e LinkedIn não entram na
  // promessa aqui (aguardando aprovação das APIs oficiais).
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // W-54 — canonical fica em app/page.tsx (no layout seria herdado por TODAS
  // as rotas e apontaria /login etc. para a home). A imagem vem de app/opengraph-image.tsx (Next injeta og:image e
  // twitter:image automaticamente a partir da convenção de arquivo).
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    siteName: SITE_NAME,
    title: 'Postador Automático — seu estrategista digital automatizado',
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Postador Automático — seu estrategista digital automatizado',
    description: SITE_DESCRIPTION,
  },
  // W-27 — PWA: ícone Apple Touch (180x180) para "Adicionar à tela de início" no iOS.
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Postador',
  },
  icons: {
    // W-54 — ícones existentes em public/icons (os mesmos do manifest PWA).
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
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
  // W-57 — removidos maximumScale e userScalable (bloquear o zoom viola WCAG 1.4.4).
  // O zoom automático do iOS ao focar campos é evitado pela fonte >= 16px
  // no mobile (text-base md:text-sm) em inputs/textarea/select.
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
