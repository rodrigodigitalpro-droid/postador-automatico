import { ThemeProvider } from 'next-themes';
import type { Metadata } from 'next';
import { Fraunces, Geist } from 'next/font/google';
import './globals.css';

// Tipografia: Fraunces (serifada EDITORIAL, com optical sizing) para títulos —
// referência das landings premium (estilo revista). Geist para corpo.
// Expostas como CSS vars consumidas em globals.css.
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

export const metadata: Metadata = {
  title: 'Postador Automático — sua marca postando todos os dias, no piloto automático',
  description:
    'A IA que cria e publica seu conteúdo todos os dias em Instagram, Threads, YouTube Shorts, TikTok e LinkedIn. Reels com b-roll, carrosséis e posts sobre o que está em alta no seu nicho — na sua voz, no horário de pico, sem você tocar em nada.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${fontHeading.variable} ${fontSans.variable}`}>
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
