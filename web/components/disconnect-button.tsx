'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { disconnectSocialAccount } from '@/app/(dashboard)/settings/actions';

// W-32 — botão de desconectar uma rede (2 cliques: pede confirmação antes,
// evitando desconexão acidental). Após desconectar, o "Conectar" reaparece.
// M-117 — a desconexão é SUAVE (remove credenciais, preserva o histórico de
// posts); reconectar retoma de onde parou.
export function DisconnectButton({ platform }: { platform: string }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  function handleClick() {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    startTransition(async () => {
      await disconnectSocialAccount(platform);
      setConfirming(false);
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onBlur={() => setConfirming(false)}
      disabled={pending}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
    >
      {pending ? (
        <>
          <Loader2 className="size-3 animate-spin" /> Desconectando…
        </>
      ) : confirming ? (
        'Confirmar?'
      ) : (
        'Desconectar'
      )}
    </button>
  );
}
