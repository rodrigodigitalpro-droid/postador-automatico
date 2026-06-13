'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';

// ============================================================
// Hero — editorial "lime spark on warm parchment".
//   Sobre o pergaminho claro, layout de duas colunas (estilo revista):
//   - Coluna de texto: eyebrow lima + headline SERIFADA (Fraunces) em
//     tinta escura + subheadline + CTAs (lima sólido / ghost) + selos.
//   - Coluna de mídia: VÍDEO emoldurado numa janela (cantos arredondados,
//     borda quente sutil, sombra suave) com halo lima atrás. O vídeo é
//     AUTOPLAY + LOOP + mudo e aparece NÍTIDO sobre o fundo claro.
//   Chips flutuantes de formatos/redes ao redor do frame.
//   No mobile: texto em cima, frame embaixo.
// ============================================================

const FLOATERS = ['Instagram', 'Threads', 'YouTube Shorts', 'Reels', 'LinkedIn'];

export function Hero() {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Autoplay robusto e SEMPRE ativo. O vídeo é decorativo, mudo e em loop —
  // tocamos para todos (inclusive com "reduzir movimento"), pois é fundo ambiente.
  // Alguns navegadores exigem play() via JS mesmo com autoPlay.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const tryPlay = () => v.play().catch(() => { /* bloqueado: poster permanece */ });
    if (v.readyState >= 2) tryPlay();
    else v.addEventListener('canplay', tryPlay, { once: true });
    const onVis = () => { if (!document.hidden) tryPlay(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      v.removeEventListener('canplay', tryPlay);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <section
      aria-label="Apresentação"
      className="bg-parchment relative isolate overflow-hidden"
    >
      {/* malha de pontos sutil e clarão de canto — atmosfera, sem véus escuros */}
      <div
        aria-hidden
        className="bg-dot-grid pointer-events-none absolute inset-0 opacity-[0.5] [mask-image:radial-gradient(80%_60%_at_50%_0%,black,transparent)]"
      />

      <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-20 pt-32 sm:px-6 sm:pb-28 sm:pt-36 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pb-32 lg:pt-40">
        {/* ----------------- COLUNA DE TEXTO ----------------- */}
        <div className="relative z-10 max-w-2xl">
          {/* eyebrow lima */}
          <span className="inline-flex items-center gap-2 text-[0.7rem] font-semibold uppercase tracking-[0.28em] text-brand">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-75" />
              <span className="relative inline-flex size-1.5 rounded-full bg-brand" />
            </span>
            Conteúdo no piloto automático
          </span>

          {/* headline SERIFADA editorial em tinta escura */}
          <h1 className="mt-6 font-heading text-[clamp(2.2rem,6vw,4.5rem)] font-medium leading-[1.02] tracking-[-0.03em] text-balance text-foreground">
            Sua marca postando{' '}
            <span className="relative inline-block italic text-brand">
              todos os dias.
              <svg
                aria-hidden
                viewBox="0 0 300 12"
                preserveAspectRatio="none"
                className="absolute -bottom-1 left-0 h-2.5 w-full text-brand/60"
              >
                <path d="M2 8 C 80 2, 220 2, 298 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </span>{' '}
            Sem gravar vídeo. Sem criar post.
          </h1>

          {/* subheadline — promessa específica (information gain: o ângulo único) */}
          <p className="mt-7 max-w-xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">
            A IA cria <strong className="font-medium text-foreground">e publica</strong> seu
            conteúdo sozinha — reels, carrosséis e posts na sua voz, sobre{' '}
            <strong className="font-medium text-foreground">o que está em alta agora</strong> no
            seu nicho. Em 5 redes de uma vez, no melhor horário, todos os dias.
          </p>

          {/* CTAs */}
          <div className="mt-9 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <Button
              render={<Link href="/register" />}
              size="lg"
              className="shimmer-cta group h-12 w-full bg-brand px-7 text-base font-semibold text-brand-foreground shadow-lg shadow-brand/25 transition-all hover:bg-brand/90 hover:shadow-xl hover:shadow-brand/35 sm:w-auto"
            >
              Começar grátis — {TRIAL_DURATION_DAYS} dias sem cartão
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Button>
            <Button
              render={<a href="#planos" />}
              variant="outline"
              size="lg"
              className="h-12 w-full border-border bg-card/60 px-7 text-base text-foreground backdrop-blur hover:bg-card hover:text-foreground sm:w-auto"
            >
              Ver planos
            </Button>
          </div>

          {/* selos de confiança */}
          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-brand" /> Sem cartão de crédito
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-brand" /> Cancele quando quiser
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-brand" /> Publica em 5 redes
            </span>
          </div>
        </div>

        {/* ----------------- COLUNA DE MÍDIA: vídeo emoldurado ----------------- */}
        <div className="relative z-10">
          {/* halo lima atrás do frame */}
          <div
            aria-hidden
            className="hero-halo pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] bg-[radial-gradient(60%_60%_at_70%_30%,color-mix(in_oklch,var(--brand)_45%,transparent),transparent_70%)] blur-2xl"
          />

          {/* janela / mockup com o vídeo */}
          <div className="hero-frame relative mx-auto max-w-md overflow-hidden rounded-[1.75rem] border border-border bg-card p-2 lg:max-w-none">
            {/* barra de janela */}
            <div className="flex items-center gap-1.5 px-3 pb-2 pt-1">
              <span className="size-2.5 rounded-full bg-brand/70" />
              <span className="size-2.5 rounded-full bg-iris/60" />
              <span className="size-2.5 rounded-full bg-muted-foreground/30" />
              <span className="ml-2 inline-flex items-center gap-1.5 text-[0.7rem] font-medium text-muted-foreground">
                <Sparkles className="size-3 text-brand" />
                gerando seu conteúdo…
              </span>
            </div>
            <div className="relative overflow-hidden rounded-[1.25rem] ring-1 ring-foreground/5">
              <video
                ref={videoRef}
                className="aspect-[4/5] h-full w-full object-cover sm:aspect-[16/11] lg:aspect-[4/5]"
                poster="/hero/poster.jpg"
                src="/hero/hero.mp4"
                muted
                loop
                autoPlay
                playsInline
                preload="auto"
                tabIndex={-1}
              />
              {/* brilho de vidro sutil no topo, sem escurecer o vídeo */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-1/4 bg-[linear-gradient(180deg,oklch(1_0_0/0.12),transparent)]"
              />
            </div>
          </div>

          {/* chips flutuantes de redes/formatos ao redor do frame */}
          <span
            aria-hidden
            className="animate-float absolute -left-3 top-10 hidden rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-md shadow-foreground/5 sm:inline-flex"
          >
            {FLOATERS[0]}
          </span>
          <span
            aria-hidden
            className="animate-float-delayed absolute -right-2 top-1/3 hidden rounded-full border border-brand/30 bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand shadow-md shadow-brand/10 sm:inline-flex"
          >
            {FLOATERS[3]}
          </span>
          <span
            aria-hidden
            className="animate-float absolute -bottom-3 left-8 hidden rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-md shadow-foreground/5 sm:inline-flex"
          >
            {FLOATERS[1]}
          </span>
          <span
            aria-hidden
            className="animate-float-delayed absolute -right-3 bottom-12 hidden rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-md shadow-foreground/5 md:inline-flex"
          >
            {FLOATERS[2]}
          </span>
        </div>
      </div>
    </section>
  );
}
