'use client';

import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ConnectInstagramButtonProps {
  /** Variante do botão shadcn. Default: 'default'. */
  variant?: 'default' | 'outline' | 'secondary' | 'ghost' | 'link';
  /** Texto do botão. */
  label?: string;
  className?: string;
}

// Botão/link que inicia o fluxo OAuth do Instagram. Aponta para a rota
// GET /api/auth/instagram/start, que exige sessão e redireciona à Meta.
export function ConnectInstagramButton({
  variant = 'default',
  label = 'Conectar Instagram',
  className,
}: ConnectInstagramButtonProps) {
  return (
    <Button
      variant={variant}
      size="lg"
      className={className}
      nativeButton={false}
      render={<a href="/api/auth/instagram/start" />}
    >
      <Share2 className="mr-2 h-4 w-4" />
      {label}
    </Button>
  );
}
