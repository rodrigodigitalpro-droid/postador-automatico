import { ThemeProvider } from 'next-themes';
import type { Metadata } from 'next';
import { Fraunces, Geist, Inter, Space_Grotesk } from 'next/font/google';
import './globals.css';

// Tipografia do APP (painel logado): Fraunces (serifada editorial) p/ títulos +
// Geist p/ corpo. Expostas como CSS vars consumidas em globals.css.
const fontHeading = Fraunces({
  subsets: ['latin'],
  variable: '--font-heading',
  display: 'swap',
  style: ['normal', 'italic'],
});

const fontSans = Geist({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

// Tipografia da LANDING PAGE (escopo .lp-premium): Space Grotesk (display
// geométrica tech) p/ títulos + Inter (sans neutra de dashboard) p/ corpo.
// Vivem só na LP — o painel mantém Fraunces/Geist.
const fontLpDisplay = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-lp-display',
  display: 'swap',
  weight: ['500', '600', '700'],
});

const fontLpBody = Inter({
  subsets: ['latin'],
  variable: '--font-lp-body',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Postador Automático — seu estrategista digital automatizado',
  description:
    'Um estrategista com IA que estuda sua marca, pesquisa o que está em alta agora e transforma isso em conteúdo pronto para Instagram, Threads, YouTube Shorts, TikTok e LinkedIn. Da estratégia ao post publicado — você decide o quanto quer participar.',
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
      className={`${fontHeading.variable} ${fontSans.variable} ${fontLpDisplay.variable} ${fontLpBody.variable}`}
    >
      <body className="min-h-screen bg-background font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
