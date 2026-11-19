'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Clapperboard, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generateScriptNow } from '@/app/(dashboard)/actions';
import { markAutoRefreshInFlight } from '@/components/auto-refresh';

// M-53 — "Gerar roteiro agora": dispara o Roteirista credit-aware sob demanda.
// O roteiro novo aparece na lista ao recarregar (a task roda na nuvem ~1-2 min).
//
// ROTEIRO EM LOOP (seamless loop) — toggle ORTOGONAL ao formato, DEFAULT OFF:
// quando ligado, o roteiro é escrito pra emendar a última fala na primeira no
// replay automático, incentivando reassistir. O valor flui daqui →
// generateScriptNow(loop) → task → engine.
export function GenerateScriptButton({ className }: { className?: string }) {
  const [pending, startTransition] = useTransition();
  const [loop, setLoop] = useState(false);

  function handleClick() {
    startTransition(async () => {
      const result = await generateScriptNow(loop);
      if (!result.success) {
        toast.error(result.error);
      } else {
        // G6-roteiros-refresh — a task roda na nuvem ~1-2 min; um setTimeout(4000)
        // de router.refresh() nunca alcançava isso (roteiro ainda não estava
        // pronto). Quem repõe a lista sozinho é o <AutoRefresh /> da página.
        // W-60 — avisa o AutoRefresh pra acelerar (15 s) enquanto a task roda.
        markAutoRefreshInFlight();
        toast.success('Gerando um roteiro novo — chega na lista em alguns minutos.');
      }
    });
  }

  return (
    <div className={`flex flex-col items-start gap-2 sm:items-end ${className ?? ''}`}>
      <Button onClick={handleClick} disabled={pending}>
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
      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-foreground/10 bg-muted/30 px-3 py-1.5 text-sm transition hover:bg-muted/40">
        <input
          type="checkbox"
          className="mt-0.5 size-3.5 accent-primary"
          checked={loop}
          disabled={pending}
          onChange={(e) => setLoop(e.target.checked)}
        />
        <span className="flex flex-col leading-tight">
          <span className="font-medium text-foreground">Roteiro em loop</span>
          <span className="text-[11px] text-muted-foreground">
            faz o vídeo emendar no começo e incentiva reassistir
          </span>
        </span>
      </label>
    </div>
  );
}
