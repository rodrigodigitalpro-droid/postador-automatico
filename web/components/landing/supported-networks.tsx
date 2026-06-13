'use client';

import { useEffect, useRef } from 'react';
import type { IconType } from 'react-icons';
import { SiInstagram, SiThreads, SiTiktok, SiYoutubeshorts } from 'react-icons/si';
import { FaLinkedinIn } from 'react-icons/fa6';

// ============================================================
// SupportedNetworks — faixa cinematográfica "publica em todas as redes".
//   Contraste intencional com o pergaminho claro: palco ESCURO com o
//   mesmo vídeo do hero (/hero/hero.mp4) como fundo full-width, overlay
//   oklch escuro + grão para legibilidade. Na frente, um marquee infinito
//   SEM EMENDA das LOGOS OFICIAIS (Simple Icons via react-icons), em
//   monocromático branco, com a cor da marca no hover.
//
//   Motion (princípios profissionais):
//   - Loop contínuo do marquee → easing `linear`, ~32s/volta, só transform.
//   - Entrada das logos ao entrar na viewport → fade + translateY + blur→0
//     com ease-out e stagger ~40ms (sempre visível sem JS / reduced-motion).
//   - O vídeo de fundo é decorativo: roda no desktop mesmo com reduced-motion
//     (não trava nada). O MARQUEE respeita reduced-motion (congela, logos
//     ficam visíveis). Em telas pequenas/sem autoplay, o poster cobre.
// ============================================================

type Network = {
  /** Nome acessível da rede. */
  name: string;
  /** Logo oficial (Simple Icons, monocromático via currentColor). */
  Icon: IconType;
  /** Cor oficial da marca, aplicada no hover. */
  brand: string;
};

// As 5 redes com publicação implementada no motor (v4.2). Threads usa
// branco no hover (a cor oficial é preta — invisível sobre o palco escuro);
// LinkedIn vem do set FontAwesome (o Simple Icons removeu a marca).
const NETWORKS: readonly Network[] = [
  { name: 'Instagram', Icon: SiInstagram, brand: '#E1306C' },
  { name: 'Threads', Icon: SiThreads, brand: '#FFFFFF' },
  { name: 'YouTube Shorts', Icon: SiYoutubeshorts, brand: '#FF0000' },
  { name: 'TikTok', Icon: SiTiktok, brand: '#25F4EE' },
  { name: 'LinkedIn', Icon: FaLinkedinIn, brand: '#0A66C2' },
] as const;

export function SupportedNetworks() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);

  // Autoplay robusto do vídeo de fundo (decorativo, mudo, em loop). Mesmo
  // padrão do hero: alguns navegadores exigem play() via JS. Se bloquear,
  // o poster permanece — sem travar a faixa.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const tryPlay = () => v.play().catch(() => {});
    if (v.readyState >= 2) tryPlay();
    else v.addEventListener('canplay', tryPlay, { once: true });
    const onVis = () => {
      if (!document.hidden) tryPlay();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      v.removeEventListener('canplay', tryPlay);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Entrada das logos ao entrar na viewport (à prova de falha, igual ao
  // <Reveal>): só escondemos quando o JS marca .logos-ready E o usuário não
  // pede menos movimento. Sem JS / reduced-motion → logos já visíveis.
  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return;
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    node.classList.add('logos-ready');
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('logos-in');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-label="Redes sociais suportadas"
      className="net-band relative isolate overflow-hidden"
    >
      {/* ----- Fundo: vídeo full-width + overlay escuro + grão ----- */}
      <video
        ref={videoRef}
        aria-hidden
        tabIndex={-1}
        className="absolute inset-0 -z-20 size-full object-cover"
        poster="/hero/poster.jpg"
        src="/hero/hero.mp4"
        muted
        loop
        autoPlay
        playsInline
        preload="auto"
      />
      {/* Overlay escuro (legibilidade do branco sobre o vídeo) + tinta de marca nas bordas. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(120%_120%_at_50%_50%,oklch(0.16_0.02_158/0.62),oklch(0.12_0.02_158/0.82))]"
      />
      {/* Grão sutil para textura premium (do globals.css). */}
      <div aria-hidden className="bg-grain pointer-events-none absolute inset-0 -z-10 opacity-[0.12] mix-blend-overlay" />
      {/* Vinhetas superior/inferior para costurar com as seções claras vizinhas. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-16 bg-[linear-gradient(180deg,oklch(0.1_0.02_158/0.5),transparent)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-16 bg-[linear-gradient(0deg,oklch(0.1_0.02_158/0.5),transparent)]"
      />

      {/* ----- Frente: rótulo + marquee infinito de logos ----- */}
      <div className="relative py-12 sm:py-16">
        <p className="net-label mb-7 text-center text-[0.7rem] font-semibold uppercase tracking-[0.28em] text-white/70 sm:mb-9 sm:text-xs">
          <span className="relative mr-2 inline-flex size-1.5 align-middle">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--brand)] opacity-70" />
            <span className="relative inline-flex size-1.5 rounded-full bg-[var(--brand)]" />
          </span>
          Publica automaticamente em
        </p>

        {/* marquee: 2 cópias do trilho → translateX(-50%) faz o loop sem emenda. */}
        <div className="net-marquee-mask relative flex overflow-hidden">
          <div className="net-marquee flex w-max shrink-0 items-center">
            {[0, 1].map((copy) => (
              <ul
                key={copy}
                aria-hidden={copy === 1}
                className="flex shrink-0 items-center gap-12 pr-12 sm:gap-20 sm:pr-20"
              >
                {NETWORKS.map((net, i) => (
                  <li
                    key={`${copy}-${net.name}`}
                    className="net-logo"
                    style={{ '--logo-delay': `${i * 40}ms` } as React.CSSProperties}
                  >
                    <span
                      className="group inline-flex items-center justify-center text-white/80 transition-[color,transform] duration-300 ease-out hover:scale-110 hover:text-[var(--net-brand)]"
                      style={{ '--net-brand': net.brand } as React.CSSProperties}
                      title={net.name}
                    >
                      <net.Icon
                        aria-hidden={copy === 1}
                        role={copy === 0 ? 'img' : undefined}
                        aria-label={copy === 0 ? net.name : undefined}
                        className="size-9 drop-shadow-[0_2px_10px_oklch(0_0_0/0.4)] sm:size-12"
                      />
                      <span className="sr-only">{net.name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
