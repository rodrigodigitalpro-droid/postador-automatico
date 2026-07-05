import { ThemeProvider } from 'next-themes';
import type { Metadata } from 'next';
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
