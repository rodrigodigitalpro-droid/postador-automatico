'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Sparkles, Loader2, Film } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generateNow } from '@/app/(dashboard)/actions';
import { markAutoRefreshInFlight } from '@/components/auto-refresh';

// W-39 — "Gerar conteúdo agora": cria 1 post sob demanda (sem esperar a geração
// automática diária e sem precisar de um post existente pra Regenerar). O post
// aparece na fila pelo auto-refresh em alguns minutos.
//
// M-75/M-76 — opcional `forceFormat` força o formato (ex.: "video" = "Gerar reel
// agora"). Sempre volta como 'pending' pra você revisar antes de publicar.
export function GenerateNowButton({
  className,
  forceFormat,
  label = 'Gerar conteúdo agora',
  variant,
}: {
  className?: string;
  forceFormat?: string;
  label?: string;
  variant?: 'default' | 'outline' | 'secondary' | 'ghost';
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isReel = forceFormat === 'video';

  function handleClick() {
    startTransition(async () => {
      const result = await generateNow(forceFormat);
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success(
          isReel
            // B8 — hoje o auto-reel é o ANIMADO v4 (narração + música + karaokê);
            // não há mais LMNT nem b-roll por cena. Não prometer o que não entrega.
            ? 'Gerando um reel animado (narração + música) — chega na fila em alguns minutos.'
            : 'Gerando um post novo — chega na fila em alguns minutos.',
        );
        router.refresh();
        // W-60 — a geração não cria linha até terminar: acelera o AutoRefresh.
        markAutoRefreshInFlight();
      }
    });
  }

  return (
    <Button
      onClick={handleClick}
      disabled={pending}
      variant={variant}
      className={className}
    >
      {pending ? (
        <>
          <Loader2 className="size-4 animate-spin mr-1" />
          Gerando...
        </>
      ) : (
        <>
          {isReel ? (
            <Film className="size-4 mr-1" />
          ) : (
            <Sparkles className="size-4 mr-1" />
          )}
          {label}
        </>
      )}
    </Button>
  );
}
