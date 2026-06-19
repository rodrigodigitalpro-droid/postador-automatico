'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Clapperboard, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generateScriptNow } from '@/app/(dashboard)/actions';

// M-53 — "Gerar roteiro agora": dispara o Roteirista credit-aware sob demanda.
// O roteiro novo aparece na lista ao recarregar (a task roda na nuvem ~1-2 min).
export function GenerateScriptButton({ className }: { className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleClick() {
    startTransition(async () => {
      const result = await generateScriptNow();
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success('Gerando um roteiro novo — chega na lista em alguns minutos.');
        // Dá tempo da task rodar antes de reler.
        setTimeout(() => router.refresh(), 4000);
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
          <Clapperboard className="size-4 mr-1" />
          Gerar roteiro agora
        </>
      )}
    </Button>
  );
}
