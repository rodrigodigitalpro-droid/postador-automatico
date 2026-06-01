'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';

// ============================================================
// Hero — editorial cinematográfico (estilo das referências):
//   - VÍDEO de fundo full-bleed em AUTOPLAY + LOOP (mudo) — sempre em
//     movimento, sem depender de scroll. Reduced-motion → poster estático.
//   - Headline SERIFADA (Fraunces) grande, sobreposta no canto inferior,
//     com muito respiro. Eyebrow em small-caps. CTA sólido + ghost.
// ============================================================

export function Hero() {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Autoplay robusto e SEMPRE ativo. O vídeo é decorativo, mudo e em loop —
  // tocamos para todos (inclusive com "reduzir movimento"), pois é fundo ambiente,
  // não conteúdo essencial. Alguns navegadores exigem play() via JS mesmo com autoPlay.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const tryPlay = () => v.play().catch(() => { /* bloqueado: poster permanece */ });
    if (v.readyState >= 2) tryPlay();
    else v.addEventListener('canplay', tryPlay, { once: true });
    // Retoma se a aba voltar ao foco / após interação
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
      className="relative isolate flex min-h-[92vh] items-end overflow-hidden"
    >
      {/* ----- MÍDIA: vídeo de fundo full-bleed (autoplay loop) ----- */}
      <div aria-hidden className="absolute inset-0 z-0">
        {/* base escura garantida (legibilidade mesmo sem mídia) */}
        <div className="absolute inset-0 bg-[linear-gradient(155deg,oklch(0.17_0.04_168),oklch(0.11_0.025_172))]" />
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          poster="/hero/poster.jpg"
          src="/hero/hero.mp4"
          muted
          loop
          autoPlay
          playsInline
          preload="auto"
          tabIndex={-1}
        />
        {/* véus de legibilidade — mais leves no topo/meio (deixa o vídeo
            respirar) e concentrados na base-esquerda onde mora o texto. */}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,oklch(0.1_0.02_170/0.22)_0%,oklch(0.1_0.02_170/0.06)_38%,oklch(0.09_0.02_170/0.74)_100%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(120%_95%_at_18%_88%,oklch(0.08_0.02_170/0.62)_0%,transparent_58%)]" />
        <div className="bg-grain absolute inset-0 opacity-[0.10] mix-blend-overlay" />
        {/* transição suave para a próxima seção */}
        <div className="absolute inset-x-0 bottom-0 h-32 bg-[linear-gradient(180deg,transparent,var(--background))]" />
      </div>

      {/* ----- CONTEÚDO: editorial, ancorado embaixo à esquerda ----- */}
      <div className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16 pt-36 sm:px-6 sm:pb-24">
        <div className="max-w-3xl">
          {/* eyebrow small-caps */}
          <span className="inline-flex items-center gap-2 text-[0.7rem] font-semibold uppercase tracking-[0.28em] text-brand">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-75" />
              <span className="relative inline-flex size-1.5 rounded-full bg-brand" />
            </span>
            Conteúdo no piloto automático
          </span>

          {/* headline SERIFADA editorial */}
          <h1 className="mt-6 font-heading text-[clamp(2.6rem,8vw,5.5rem)] font-medium leading-[0.98] tracking-[-0.02em] text-balance text-[oklch(0.99_0.005_150)] drop-shadow-[0_2px_30px_oklch(0.08_0.02_168/0.6)]">
            Sua marca postando{' '}
            <span className="italic text-gradient-brand">todos os dias.</span>
            <br className="hidden sm:block" /> Sem você apertar um botão.
          </h1>

          {/* subheadline */}
          <p className="mt-7 max-w-xl text-base leading-relaxed text-pretty text-[oklch(0.92_0.012_160)] drop-shadow-[0_1px_14px_oklch(0.08_0.02_168/0.7)] sm:text-lg">
            A IA cria e publica seu conteúdo sozinha — roteiros, narração, legendas,
            carrosséis e reels pelo seu nicho e sua voz. No melhor horário de cada rede.
          </p>

          {/* CTAs */}
          <div className="mt-9 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <Button
              render={<Link href="/register" />}
              size="lg"
              className="shimmer-cta group h-12 w-full bg-brand px-7 text-base font-semibold text-brand-foreground shadow-lg shadow-brand/30 transition-all hover:bg-brand/90 hover:shadow-xl hover:shadow-brand/40 sm:w-auto"
            >
              Começar grátis — {TRIAL_DURATION_DAYS} dias sem cartão
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Button>
            <Button
              render={<a href="#planos" />}
              variant="outline"
              size="lg"
              className="h-12 w-full border-white/25 bg-white/5 px-7 text-base text-[oklch(0.97_0.01_150)] backdrop-blur hover:bg-white/12 hover:text-white sm:w-auto"
            >
              Ver planos
            </Button>
          </div>

          {/* selos de confiança */}
          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[oklch(0.88_0.012_160)]">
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
      </div>
    </section>
  );
}
