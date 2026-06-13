'use client';

import { useEffect, useRef } from 'react';
import type { IconType } from 'react-icons';
import { SiInstagram, SiThreads, SiTiktok, SiYoutubeshorts } from 'react-icons/si';
import { FaLinkedinIn } from 'react-icons/fa6';

// ============================================================
// SupportedNetworks — faixa de PROVA DE INTEGRAÇÃO (W-23).
//   Sem vídeo (corrige LCP/banda em tráfego pago mobile): palco
//   levemente elevado sobre o tema Nebula, com mesh ciano/violeta sutil
//   e marquee infinito SEM EMENDA das 5 logos OFICIAIS (monocromáticas,
//   cor da marca no hover). Funciona como trust strip — "publica de
//   verdade nessas redes". Entrada das logos com stagger; tudo respeita
//   prefers-reduced-motion (congela visível).
// ============================================================

type Network = { name: string; Icon: IconType; brand: string };

const NETWORKS: readonly Network[] = [
  { name: 'Instagram', Icon: SiInstagram, brand: '#E1306C' },
  { name: 'Threads', Icon: SiThreads, brand: '#FFFFFF' },
  { name: 'YouTube Shorts', Icon: SiYoutubeshorts, brand: '#FF0000' },
  { name: 'TikTok', Icon: SiTiktok, brand: '#25F4EE' },
  { name: 'LinkedIn', Icon: FaLinkedinIn, brand: '#0A66C2' },
] as const;

export function SupportedNetworks() {
  const sectionRef = useRef<HTMLElement | null>(null);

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
      className="net-band relative isolate overflow-hidden border-y border-border/60 bg-card/40"
    >
      {/* mesh ciano/violeta sutil + grão */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_140%_at_15%_50%,color-mix(in_oklch,var(--brand)_12%,transparent),transparent_60%),radial-gradient(60%_140%_at_85%_50%,color-mix(in_oklch,var(--iris)_12%,transparent),transparent_60%)]"
      />
      <div aria-hidden className="bg-grain pointer-events-none absolute inset-0 -z-10 opacity-[0.1] mix-blend-overlay" />

      <div className="relative py-10 sm:py-12">
        <p className="net-label mb-6 text-center text-[0.7rem] font-semibold uppercase tracking-[0.24em] text-muted-foreground sm:mb-8">
          <span className="relative mr-2 inline-flex size-1.5 align-middle">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--brand)] opacity-70" />
            <span className="relative inline-flex size-1.5 rounded-full bg-[var(--brand)]" />
          </span>
          Publica de verdade — via conexão oficial — em
        </p>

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
                      className="group inline-flex items-center justify-center text-foreground/70 transition-[color,transform] duration-300 ease-out hover:scale-110 hover:text-[var(--net-brand)]"
                      style={{ '--net-brand': net.brand } as React.CSSProperties}
                      title={net.name}
                    >
                      <net.Icon
                        aria-hidden={copy === 1}
                        role={copy === 0 ? 'img' : undefined}
                        aria-label={copy === 0 ? net.name : undefined}
                        className="size-8 sm:size-10"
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
