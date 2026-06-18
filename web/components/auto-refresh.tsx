'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// ============================================================
// AutoRefresh (W-33) — atualiza a Fila de Conteúdo em "tempo quase real":
// chama router.refresh() periodicamente (re-busca os dados do servidor sem
// recarregar a página nem perder o estado da UI), então o post gerado pelo
// motor aparece sozinho — sem o usuário ficar dando F5.
// Pausa quando a aba não está visível (economiza requisições/banco) e
// re-busca na hora ao voltar o foco.
// ============================================================
export function AutoRefresh({ intervalMs = 20000 }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timer) return;
      timer = setInterval(() => router.refresh(), intervalMs);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        router.refresh(); // atualiza na hora ao voltar pra aba
        start();
      }
    };

    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router, intervalMs]);

  return null;
}
