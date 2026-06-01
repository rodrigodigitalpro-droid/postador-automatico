import { ThemeProvider } from 'next-themes';
import type { Metadata } from 'next';
import { Bricolage_Grotesque, Geist } from 'next/font/google';
import './globals.css';

// Tipografia: Bricolage Grotesque (display editorial-técnico, distinto) para
// títulos; Geist para corpo. Expostas como CSS vars consumidas em globals.css.
const fontHeading = Bricolage_Grotesque({
  subsets: ['latin'],
  variable: '--font-heading',
  display: 'swap',
  weight: ['400', '500', '600', '700', '800'],
});

const fontSans = Geist({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Postador Automático — sua marca postando todos os dias, no piloto automático',
  description:
    'A IA que cria e publica seu conteúdo nas redes sociais todos os dias. Roteiros, narração, legendas, carrosséis e reels pelo seu nicho e voz — publicados sozinhos, no horário certo.',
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
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
