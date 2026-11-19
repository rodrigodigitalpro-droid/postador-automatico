import Link from 'next/link';
import type { Metadata } from 'next';
import { buttonVariants } from '@/components/ui/button';

// W-57 — 404 em pt-BR (substitui a página padrão em inglês do Next).
export const metadata: Metadata = {
  title: 'Página não encontrada',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <p className="text-sm font-medium text-muted-foreground">Erro 404</p>
      <h1 className="mt-2 text-2xl font-semibold">Página não encontrada</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        O endereço que você abriu não existe ou foi movido.
      </p>
      <Link href="/" className={buttonVariants({ className: 'mt-6' })}>
        Voltar para o início
      </Link>
    </main>
  );
}
