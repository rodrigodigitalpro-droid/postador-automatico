import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLinkPageData } from '@/lib/link-page';

// ============================================================
// M-114 #link-page — PÁGINA DE LINKS PÚBLICA  (/links/[handle])
//
// Substitui linktree/beacons: um perfil público, mobile-first (9:16-friendly),
// com os links RASTREADOS que já existem (cada botão passa por /r/{code} e conta
// o clique no funil de conversão da Fase 4). Rota PÚBLICA, fora do grupo
// (dashboard) — usa o layout raiz (tema Nebula dark forçado).
//
// HONESTIDADE (M-114): só o que já é público no perfil. Zero mock. Um item só
// aparece se há trackedUrl REAL por trás. Handle inválido → notFound().
// ============================================================

export const runtime = 'nodejs';
// Dados públicos podem ser cacheados por curtos períodos; revalida a cada hora
// para pegar posts novos sem martelar o banco a cada visita.
export const revalidate = 3600;

type PageProps = {
  // Next 15: params é uma Promise.
  params: Promise<{ handle: string }>;
};

/** Monograma (1ª letra do nome, fallback @handle) para o avatar gradiente. */
function monogram(name: string, handle: string): string {
  const source = (name || handle || '?').trim();
  return (source[0] ?? '?').toUpperCase();
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { handle } = await params;
  const data = await getLinkPageData(handle);
  if (!data) {
    return { title: 'Página não encontrada' };
  }
  return {
    title: `${data.account.name} — links`,
    description: `Os links de @${data.account.handle}. Conteúdo, oferta e novidades em um só lugar.`,
    robots: { index: true, follow: true },
  };
}

export default async function LinkPage({ params }: PageProps) {
  const { handle } = await params;
  const data = await getLinkPageData(handle);

  // Handle inválido / sem conta ativa → 404 honesto.
  if (!data) {
    notFound();
  }

  const { account, offer, items } = data;

  return (
    // Fundo Nebula inline (o .bg-nebula de globals.css é escopado em .lp-premium
    // e não valeria aqui) — mesmos radiais ciano/violeta sobre o quase-preto.
    <main
      className="relative flex min-h-screen flex-col items-center px-5 py-12"
      style={{
        background:
          'radial-gradient(60% 80% at 15% -5%, oklch(0.797 0.134 211.5 / 0.18) 0%, transparent 55%), radial-gradient(55% 80% at 85% 0%, oklch(0.657 0.176 286.1 / 0.2) 0%, transparent 55%), var(--background)',
      }}
    >
      {/* Coluna estreita, formato de perfil de celular (9:16-friendly). */}
      <div className="flex w-full max-w-md flex-1 flex-col items-center">
        {/* ── Cabeçalho: monograma gradiente + nome + @handle ── */}
        <header className="flex flex-col items-center text-center">
          <div
            className="flex size-24 items-center justify-center rounded-full text-4xl font-bold text-[oklch(0.18_0.04_250)] shadow-lg"
            style={{
              backgroundImage:
                'linear-gradient(135deg, oklch(0.797 0.134 211.5) 0%, oklch(0.72 0.17 250) 50%, oklch(0.657 0.176 286.1) 100%)',
            }}
            aria-hidden="true"
          >
            {monogram(account.name, account.handle)}
          </div>
          <h1 className="mt-5 font-heading text-2xl font-semibold text-foreground">
            {account.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">@{account.handle}</p>
        </header>

        {/* ── Card da OFERTA em destaque (só quando há link real) ── */}
        {offer && (
          <Link
            href={offer.href}
            className="glow-cyan mt-8 block w-full rounded-2xl border border-border bg-card p-5 transition-transform hover:scale-[1.02]"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-[oklch(0.797_0.134_211.5)]">
              Em destaque
            </p>
            <p className="mt-1.5 font-heading text-lg font-semibold text-foreground">
              {offer.title}
            </p>
            {offer.description && (
              <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                {offer.description}
              </p>
            )}
          </Link>
        )}

        {/* ── Lista de posts recentes como botões grandes ── */}
        {items.length > 0 ? (
          <nav className="mt-6 flex w-full flex-col gap-3" aria-label="Publicações recentes">
            {items.map((item) => (
              <Link
                key={item.code}
                href={item.href}
                className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-4 text-left transition-colors hover:border-[oklch(0.797_0.134_211.5_/_0.6)] hover:bg-accent"
              >
                <span className="line-clamp-2 text-sm font-medium text-foreground">
                  {item.title}
                </span>
                <span
                  className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-[oklch(0.797_0.134_211.5)]"
                  aria-hidden="true"
                >
                  →
                </span>
              </Link>
            ))}
          </nav>
        ) : (
          !offer && (
            <p className="mt-10 text-center text-sm text-muted-foreground">
              Ainda não há links publicados por aqui.
            </p>
          )
        )}

        {/* ── Rodapé discreto: growth loop do SaaS ── */}
        <footer className="mt-auto pt-12">
          <Link
            href="/"
            className="text-xs text-muted-foreground/70 transition-colors hover:text-muted-foreground"
          >
            feito com{' '}
            <span className="font-medium text-muted-foreground">Postador Automático</span>
          </Link>
        </footer>
      </div>
    </main>
  );
}
