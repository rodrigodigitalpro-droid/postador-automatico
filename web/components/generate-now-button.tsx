'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Sparkles, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generateNow } from '@/app/(dashboard)/actions';

// W-39 — "Gerar conteúdo agora": cria 1 post sob demanda (sem esperar a geração
// automática diária e sem precisar de um post existente pra Regenerar). O post
// aparece na fila pelo auto-refresh em alguns minutos.
export function GenerateNowButton({ className }: { className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleClick() {
    startTransition(async () => {
      const result = await generateNow();
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success('Gerando um post novo — chega na fila em alguns minutos.');
        router.refresh();
      }
    });
  }

  return (
    <Button onClick={handleClick} disabled={pending} className={className}>
      {pending ? (
        <>
          <Loader2 className="size-4 animate-spin mr-1" />
          Gerando...
        </>
      ) : (
        <>
          <Sparkles className="size-4 mr-1" />
          Gerar conteúdo agora
        </>
      )}
    </Button>
  );
}
