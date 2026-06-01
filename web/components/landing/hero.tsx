'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';

// ============================================================
// Hero — hero cinematográfico dominante, conduzido por VÍDEO e
// controlado pelo SCROLL ("Studio Aurora").
//
// TÉCNICA
//   - Hero pinado (sticky) dentro de uma trilha de scroll alta
//     (HERO_VH). O progresso do scroll dentro dessa trilha mapeia
//     para video.currentTime (scrubbing), suavizado por lerp em
//     requestAnimationFrame para um avanço sedoso, sem jank.
//   - 3 estados de texto premium fazem crossfade conforme o scroll
//     avança, alinhados ao avanço da mídia.
//
// FALLBACKS (robustos)
//   - prefers-reduced-motion: poster estático + 1º estado de texto,
//     sem scrubbing, sem trilha alta.
//   - Mobile/iOS (scrubbing não-confiável): autoplay-muted-loop
//     suave, sem matemática de scroll; layout normal.
//
// Sem libs extras (sem GSAP/Lenis/framer-motion): scroll nativo +
// rAF + matchMedia. Coerente com tokens oklch da landing.
// ============================================================

// Altura total da trilha de scroll do hero (em vh). Quanto maior,
// mais "longa"/lenta é a timeline conduzida pelo scroll.
const HERO_VH = 320;

// Estados de texto sincronizados (crossfade por progresso de scroll).
// progresso [0,1] em que cada estado fica em foco.
const SCENES = [
  {
    at: 0.0,
    eyebrow: 'Conteúdo no piloto automático',
    title: (
      <>
        Sua marca postando todos os dias.{' '}
        <span className="text-gradient-brand">Sem você apertar nenhum botão.</span>
      </>
    ),
    body: 'A IA cria e publica seu conteúdo sozinha — roteiros, narração, legendas, carrosséis e reels pelo seu nicho e sua voz.',
  },
  {
    at: 0.4,
    eyebrow: 'Gerado pela IA, na sua voz',
    title: (
      <>
        Roteiro, arte e legenda <span className="text-gradient-brand">prontos antes de você acordar.</span>
      </>
    ),
    body: 'Cada post nasce do seu tom de marca e cai no calendário, no melhor horário de cada rede — sem template genérico.',
  },
  {
    at: 0.78,
    eyebrow: 'Distribuído em todas as redes',
    title: (
      <>
        Publicado sozinho, <span className="text-gradient-brand">todos os dias, sem falhar.</span>
      </>
    ),
    body: 'Instagram, TikTok, YouTube, Kwai e Telegram. Você configura uma vez e a sua autoridade cresce no automático.',
  },
] as const;

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function Hero() {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // progresso "alvo" (scroll) e "atual" (suavizado por lerp)
  const targetRef = useRef(0);
  const currentRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const durationRef = useRef(0);

  // modo: 'scrub' (desktop, motion ok) | 'loop' (mobile) | 'static' (reduced-motion)
  const [mode, setMode] = useState<'scrub' | 'loop' | 'static'>('static');
  // estado de texto ativo (índice em SCENES) — atualizado a partir do scroll
  const [scene, setScene] = useState(0);
  const sceneRef = useRef(0);

  // ---- decide o modo conforme ambiente (uma vez no cliente) ----
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // heurística mobile/coarse-pointer (scrubbing de vídeo é não-confiável em iOS)
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const narrow = window.innerWidth < 768;
    if (reduce) setMode('static');
    else if (coarse || narrow) setMode('loop');
    else setMode('scrub');
  }, []);

  // ---- modo scrub: scroll → currentTime, suavizado via rAF ----
  useEffect(() => {
    if (mode !== 'scrub') return;
    const track = trackRef.current;
    const video = videoRef.current;
    if (!track || !video) return;

    video.pause();

    const computeTarget = () => {
      const rect = track.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight;
      // quanto já rolamos dentro da trilha (0 no topo, 1 no fim do sticky)
      const progress = scrollable > 0 ? clamp01(-rect.top / scrollable) : 0;
      targetRef.current = progress;

      // estado de texto a partir do progresso (último "at" <= progress)
      let idx = 0;
      for (let i = 0; i < SCENES.length; i++) {
        if (progress >= SCENES[i].at) idx = i;
      }
      if (idx !== sceneRef.current) {
        sceneRef.current = idx;
        setScene(idx);
      }
    };

    const onMeta = () => {
      durationRef.current = video.duration || 0;
    };
    if (video.readyState >= 1) onMeta();
    video.addEventListener('loadedmetadata', onMeta);

    const tick = () => {
      // lerp suave em direção ao alvo
      const cur = currentRef.current;
      const tgt = targetRef.current;
      const next = cur + (tgt - cur) * 0.08;
      currentRef.current = Math.abs(tgt - next) < 0.0005 ? tgt : next;

      const dur = durationRef.current;
      if (dur > 0) {
        const time = clamp01(currentRef.current) * (dur - 0.05);
        // só busca se houver diferença perceptível (evita travar o decoder)
        if (Math.abs(video.currentTime - time) > 0.02) {
          try {
            video.currentTime = time;
          } catch {
            /* seek pode falhar momentaneamente; ignora */
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    const onScroll = () => computeTarget();
    computeTarget();
    rafRef.current = requestAnimationFrame(tick);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      video.removeEventListener('loadedmetadata', onMeta);
    };
  }, [mode]);

  // ---- modo loop (mobile): autoplay muted loop suave ----
  useEffect(() => {
    if (mode !== 'loop') return;
    const video = videoRef.current;
    if (!video) return;
    video.play().catch(() => {
      /* autoplay bloqueado: poster permanece, sem erro */
    });
  }, [mode]);

  const isScrub = mode === 'scrub';
  const active = SCENES[scene];

  return (
    <section aria-label="Apresentação" className="relative">
      {/* TRILHA: alta só no modo scrub; nos demais ocupa um viewport */}
      <div
        ref={trackRef}
        style={isScrub ? { height: `${HERO_VH}vh` } : undefined}
        className={isScrub ? 'relative' : 'relative'}
      >
        {/* PALCO pinado */}
        <div
          className={
            'isolate ' +
            (isScrub
              ? 'sticky top-0 flex h-screen items-center overflow-hidden'
              : 'relative flex min-h-screen items-center overflow-hidden')
          }
        >
          {/* ----- MÍDIA: vídeo de fundo full-bleed ----- */}
          <div aria-hidden className="absolute inset-0 z-0">
            {/* Base escura GARANTIDA: mantém o texto legível mesmo antes do
                vídeo/poster carregar, em reduced-motion, ou se a mídia falhar. */}
            <div className="absolute inset-0 bg-[linear-gradient(155deg,oklch(0.18_0.04_168),oklch(0.12_0.025_172))]" />
            <video
              ref={videoRef}
              className="h-full w-full object-cover"
              poster="/hero/poster.jpg"
              src="/hero/hero.mp4"
              muted
              playsInline
              loop={mode === 'loop'}
              autoPlay={mode === 'loop'}
              preload={mode === 'static' ? 'none' : 'auto'}
              tabIndex={-1}
            />
            {/* Véu de legibilidade — escurece base e laterais sem matar a cor */}
            <div className="absolute inset-0 bg-[linear-gradient(180deg,oklch(0.12_0.02_168/0.55)_0%,oklch(0.12_0.02_168/0.25)_38%,oklch(0.1_0.02_168/0.78)_100%)]" />
            <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_15%_40%,transparent_30%,oklch(0.1_0.02_168/0.6)_100%)]" />
            {/* grão sutil coerente com a landing */}
            <div className="bg-grain absolute inset-0 opacity-[0.10] mix-blend-overlay" />
            {/* transição suave do hero para a próxima seção */}
            <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(180deg,transparent,var(--background))]" />
          </div>

          {/* ----- CONTEÚDO: copy + CTA sobre a mídia ----- */}
          <div className="relative z-10 mx-auto w-full max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              {/* estados de texto em crossfade (empilhados, só 1 visível) */}
              <div className="relative">
                {SCENES.map((s, i) => {
                  const isActive = i === scene;
                  return (
                    <div
                      key={i}
                      aria-hidden={!isActive}
                      className={
                        // primeiro é estático no fluxo; os demais sobrepõem
                        (i === 0 ? 'relative' : 'absolute inset-0') +
                        ' transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ' +
                        (isActive
                          ? 'opacity-100 translate-y-0 blur-0'
                          : 'pointer-events-none opacity-0 translate-y-3 blur-[2px]')
                      }
                    >
                      <span className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand/10 px-3 py-1 text-xs font-medium text-brand backdrop-blur">
                        <span className="relative flex size-1.5">
                          <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-75" />
                          <span className="relative inline-flex size-1.5 rounded-full bg-brand" />
                        </span>
                        {s.eyebrow}
                      </span>
                      <h1 className="mt-5 font-heading text-[clamp(2rem,7vw,4.25rem)] font-semibold leading-[1.04] tracking-[-0.02em] text-balance text-[oklch(0.98_0.01_150)] drop-shadow-[0_2px_24px_oklch(0.1_0.02_168/0.5)]">
                        {s.title}
                      </h1>
                      <p className="mt-5 max-w-xl text-base text-pretty text-[oklch(0.9_0.015_160)] drop-shadow-[0_1px_12px_oklch(0.1_0.02_168/0.6)] sm:text-lg">
                        {s.body}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* CTA fixo (não troca com as cenas) */}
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
                  className="h-12 w-full border-[oklch(0.98_0.01_150)]/25 bg-[oklch(0.98_0.01_150)]/5 px-7 text-base text-[oklch(0.96_0.01_150)] backdrop-blur hover:bg-[oklch(0.98_0.01_150)]/12 hover:text-[oklch(0.98_0.01_150)] sm:w-auto"
                >
                  Ver planos
                </Button>
              </div>

              {/* selos de confiança */}
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[oklch(0.86_0.015_160)]">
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

          {/* indicador de scroll (só no modo scrub) + barra de progresso */}
          {isScrub && (
            <>
              <div className="pointer-events-none absolute bottom-6 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1.5 text-[oklch(0.9_0.015_160)]/70">
                <span className="text-[10px] font-medium uppercase tracking-[0.25em]">Role para explorar</span>
                <ChevronDown className="size-4 animate-bounce" />
              </div>
              <ScrollProgress sceneCount={SCENES.length} activeScene={scene} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

// Pequenos "ticks" verticais à direita indicando o avanço entre cenas.
function ScrollProgress({ sceneCount, activeScene }: { sceneCount: number; activeScene: number }) {
  return (
    <div className="pointer-events-none absolute right-5 top-1/2 hidden -translate-y-1/2 flex-col items-center gap-2 sm:flex">
      {Array.from({ length: sceneCount }).map((_, i) => (
        <span
          key={i}
          className={
            'h-8 w-0.5 rounded-full transition-all duration-500 ' +
            (i === activeScene ? 'bg-brand' : 'bg-[oklch(0.98_0.01_150)]/20')
          }
        />
      ))}
    </div>
  );
}
