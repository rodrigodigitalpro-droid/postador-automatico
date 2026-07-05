'use client';

import { useEffect, useRef } from 'react';
import type { IconType } from 'react-icons';
import { SiInstagram, SiThreads, SiTiktok, SiYoutubeshorts } from 'react-icons/si';
import { FaLinkedinIn } from 'react-icons/fa6';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  type Platform,
} from '@/lib/platforms';

// ============================================================
// SupportedNetworks — faixa de PROVA DE INTEGRAÇÃO (W-23 + W-27).
//   Sem vídeo (corrige LCP/banda em tráfego pago mobile): palco
//   levemente elevado sobre o tema Nebula, com mesh ciano/violeta sutil
//   e MARQUEE INFINITO SEM EMENDA das logos OFICIAIS (monocromáticas,
//   cor da marca no hover). Funciona como trust strip — "publica de
//   verdade nessas redes".
//
//   D1 (M-108) — HONESTIDADE: o marquee "publica de verdade" só traz as
//   redes 'ready' (Instagram, Threads, YouTube Shorts). TikTok e LinkedIn
//   ('credential') aparecem numa linha SEPARADA, esmaecidas e com o rótulo
//   "aguardando aprovação das APIs oficiais" — sem prazo implícito. Fonte de
//   verdade = platforms.ts (PLATFORM_AUTOMATION).
//
//   W-27: cada cópia repete a lista REPEAT× para ficar mais larga que a
//   tela — assim a esteira PREENCHE a faixa inteira (sem o vão que
//   aparecia em telas largas), animando ou congelada. O loop continua
//   sem emenda porque o CSS desloca -50% sobre 2 cópias idênticas.
//   Entrada com stagger; tudo respeita prefers-reduced-motion.
// ============================================================

type Network = { name: string; Icon: IconType; brand: string };

// Ícone + cor de marca por plataforma (só apresentação; nomes/estado vêm de
// platforms.ts). Kwai não tem ícone aqui pois não é exibido na faixa.
const NETWORK_UI: Partial<Record<Platform, { Icon: IconType; brand: string }>> = {
  instagram: { Icon: SiInstagram, brand: '#E1306C' },
  threads: { Icon: SiThreads, brand: '#FFFFFF' },
  youtube: { Icon: SiYoutubeshorts, brand: '#FF0000' },
  tiktok: { Icon: SiTiktok, brand: '#25F4EE' },
  linkedin: { Icon: FaLinkedinIn, brand: '#0A66C2' },
};

// Redes com publicação oficial LIBERADA (entram no marquee "publica de verdade").
const NETWORKS: readonly Network[] = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'ready' && NETWORK_UI[p],
).map((p) => ({ name: PLATFORM_LABEL[p], Icon: NETWORK_UI[p]!.Icon, brand: NETWORK_UI[p]!.brand }));

// Redes AGUARDANDO aprovação das APIs oficiais ('credential') — linha separada,
// esmaecida, sem prazo prometido.
const PENDING_NETWORKS: readonly Network[] = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'credential' && NETWORK_UI[p],
).map((p) => ({ name: PLATFORM_LABEL[p], Icon: NETWORK_UI[p]!.Icon, brand: NETWORK_UI[p]!.brand }));

// Repetições por cópia: ~600px (desktop) × 4 ≈ 2400px > qualquer viewport
// usual, garantindo que UMA cópia já cubra a faixa toda sem vão.
const REPEAT = 4;
const LOOP: readonly Network[] = Array.from({ length: REPEAT }, () => NETWORKS).flat();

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
                {LOOP.map((net, i) => {
                  // Só a 1ª ocorrência de cada rede na 1ª cópia é anunciada a
                  // leitores de tela; repetições/2ª cópia são decorativas.
                  const labeled = copy === 0 && i < NETWORKS.length;
                  return (
                    <li
                      key={`${copy}-${i}-${net.name}`}
                      className="net-logo"
                      style={
                        { '--logo-delay': `${(i % NETWORKS.length) * 40}ms` } as React.CSSProperties
                      }
                    >
                      <span
                        className="group inline-flex items-center justify-center text-foreground/70 transition-[color,transform] duration-300 ease-out hover:scale-110 hover:text-[var(--net-brand)]"
                        style={{ '--net-brand': net.brand } as React.CSSProperties}
                        title={net.name}
                      >
                        <net.Icon
                          aria-hidden={!labeled}
                          role={labeled ? 'img' : undefined}
                          aria-label={labeled ? net.name : undefined}
                          className="size-8 sm:size-10"
                        />
                        {labeled && <span className="sr-only">{net.name}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ))}
          </div>
        </div>

        {/* D1 (M-108) — redes aguardando aprovação das APIs oficiais: linha
            SEPARADA, logos esmaecidas + badge honesto (sem prazo implícito). */}
        {PENDING_NETWORKS.length > 0 && (
          <div className="mt-8 flex flex-col items-center gap-3 sm:mt-10">
            <ul className="flex items-center gap-8 opacity-40 grayscale sm:gap-12">
              {PENDING_NETWORKS.map((net) => (
                <li key={net.name}>
                  <net.Icon
                    role="img"
                    aria-label={net.name}
                    className="size-7 text-foreground/70 sm:size-8"
                  />
                </li>
              ))}
            </ul>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/40 px-3 py-1 text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
              {PENDING_NETWORKS.map((n) => n.name).join(' e ')} — aguardando aprovação das APIs oficiais
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
