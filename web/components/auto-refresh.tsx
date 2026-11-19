'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  CLIENT_IN_FLIGHT_WINDOW_MS,
  nextIntervalMs,
} from '@/lib/auto-refresh-policy';

const IN_FLIGHT_EVENT = 'auto-refresh:in-flight';

/**
 * W-60 — avisa o <AutoRefresh /> da página que uma ação do usuário disparou
 * trabalho na nuvem SEM marcador no banco (ex.: gerar roteiro, vasculhar o
 * radar): o polling acelera pra 15 s por CLIENT_IN_FLIGHT_WINDOW_MS.
 */
export function markAutoRefreshInFlight() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(IN_FLIGHT_EVENT));
}

// ============================================================
// AutoRefresh (W-33) — atualiza a Fila de Conteúdo em "tempo quase real":
// chama router.refresh() periodicamente (re-busca os dados do servidor sem
// recarregar a página nem perder o estado da UI), então o post gerado pelo
// motor aparece sozinho — sem o usuário ficar dando F5.
//
// W-60 — intervalo ADAPTATIVO (política em lib/auto-refresh-policy): 15 s com
// item em trânsito (prop `inFlight`, calculada pela página com os dados já
// carregados, ou markAutoRefreshInFlight()), 120 s parado, e PAUSA com a aba
// oculta ou após 10 min sem interação. Ao voltar (aba visível / interação
// depois da pausa) re-busca na hora e retoma.
// ============================================================
export function AutoRefresh({ inFlight = false }: { inFlight?: boolean }) {
  const router = useRouter();
  const inFlightRef = useRef(inFlight);
  const rescheduleRef = useRef<(() => void) | null>(null);

  // A prop muda a cada refresh (server re-renderiza): reagenda com o intervalo
  // novo sem recriar os listeners.
  useEffect(() => {
    inFlightRef.current = inFlight;
    rescheduleRef.current?.();
  }, [inFlight]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let paused = false;
    let lastInteraction = Date.now();
    let clientInFlightUntil = 0;

    const currentInterval = () =>
      nextIntervalMs({
        inFlight: inFlightRef.current || Date.now() < clientInFlightUntil,
        idleMs: Date.now() - lastInteraction,
        hidden: document.hidden,
      });

    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      clear();
      const delay = currentInterval();
      if (delay === null) {
        paused = true;
        return;
      }
      paused = false;
      timer = setTimeout(tick, delay);
    };

    const tick = () => {
      timer = null;
      // Reavalia na hora do disparo: se ficou ocioso/oculto no meio da espera,
      // pausa SEM refresh.
      if (currentInterval() === null) {
        paused = true;
        return;
      }
      router.refresh();
      schedule();
    };

    const resume = () => {
      router.refresh(); // dados podem estar velhos depois da pausa
      schedule();
    };

    const onVisibility = () => {
      if (document.hidden) {
        clear();
        paused = true;
      } else {
        lastInteraction = Date.now();
        resume(); // atualiza na hora ao voltar pra aba
      }
    };

    const onInteraction = () => {
      lastInteraction = Date.now();
      if (paused && !document.hidden) resume();
    };

    const onInFlight = () => {
      clientInFlightUntil = Date.now() + CLIENT_IN_FLIGHT_WINDOW_MS;
      lastInteraction = Date.now();
      schedule();
    };

    rescheduleRef.current = () => {
      if (!paused) schedule();
    };

    const interactionEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    for (const ev of interactionEvents) {
      window.addEventListener(ev, onInteraction, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(IN_FLIGHT_EVENT, onInFlight);
    schedule();

    return () => {
      clear();
      rescheduleRef.current = null;
      for (const ev of interactionEvents) {
        window.removeEventListener(ev, onInteraction);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(IN_FLIGHT_EVENT, onInFlight);
    };
  }, [router]);

  return null;
}
