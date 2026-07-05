import Link from 'next/link';
import { ArrowRight, Check, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
} from '@/lib/platforms';
import { ProductConsole } from '@/components/landing/product-console';

// D1 (M-108) — HONESTIDADE: só as redes 'ready' publicam de fato. Derivamos a
// lista de platforms.ts (fonte de verdade) em vez de hardcodar as 5 antigas.
const REDES_PUBLICA = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'ready',
).map((p) => PLATFORM_LABEL[p]);

// ============================================================
// Hero — "Nebula" premium dark (W-23). Duas colunas no desktop:
//   - Texto: eyebrow + headline display (Space Grotesk) com frase em
//     gradiente ciano→violeta, subheadline, 3 provas de mecanismo, CTAs
//     (gradiente / ghost) e selos de risco-zero + confiança.
//   - Visual: <ProductConsole> (mockup CSS da central de estratégia).
//   Padding-top contido para a proposta de valor caber acima da dobra.
// ============================================================

export function Hero() {
  return (
    <section aria-label="Apresentação" className="bg-nebula relative isolate overflow-hidden">
      {/* grade blueprint sutil */}
      <div
        aria-hidden
        className="bg-line-grid pointer-events-none absolute inset-0 opacity-[0.35] [mask-image:radial-gradient(85%_60%_at_50%_0%,black,transparent)]"
      />

      <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-20 pt-24 sm:px-6 sm:pb-24 sm:pt-28 lg:grid-cols-[1.02fr_0.98fr] lg:gap-12 lg:pb-28">
        {/* ----------------- TEXTO ----------------- */}
        <div className="relative z-10 max-w-2xl">
          <span className="lp-in inline-flex items-center gap-2 rounded-full border border-iris/30 bg-iris/10 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-iris">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-iris opacity-75" />
              <span className="relative inline-flex size-1.5 rounded-full bg-iris" />
            </span>
            Seu estrategista digital, automatizado
          </span>

          <h1 className="lp-in-lcp mt-6 font-heading text-[clamp(2.1rem,5.5vw,4rem)] font-bold leading-[1.05] tracking-[-0.02em] text-balance text-foreground">
            Da estratégia ao post publicado —{' '}
            <span className="lp-shine">sem você abrir o aplicativo</span>
          </h1>

          <p
            className="lp-in mt-6 max-w-xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg"
            style={{ '--in-delay': '140ms' } as React.CSSProperties}
          >
            Um estrategista com IA que estuda sua marca, pesquisa o que está em alta
            agora e transforma isso em conteúdo pronto e publicado no{' '}
            {REDES_PUBLICA.join(', ')}. <strong className="font-medium text-foreground">Você decide o quanto quer participar.</strong>
          </p>

          {/* provas de mecanismo */}
          <ul
            className="lp-in mt-6 flex flex-col gap-2.5"
            style={{ '--in-delay': '220ms' } as React.CSSProperties}
          >
            {[
              'Briefing, estratégia, criação, publicação e métricas em um só fluxo',
              'Três modos de controle: automático, com curadoria ou manual',
              'Comece pelo briefing da sua marca em poucos minutos',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-sm text-foreground/85">
                <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                {item}
              </li>
            ))}
          </ul>

          {/* CTAs */}
          <div
            className="lp-in mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center"
            style={{ '--in-delay': '300ms' } as React.CSSProperties}
          >
            <Button
              render={<Link href="/register" />}
              size="lg"
              className="cta-gradient cta-breathe shimmer-cta group h-12 w-full rounded-xl px-7 text-base font-semibold shadow-lg shadow-brand/25 sm:w-auto"
            >
              Começar grátis
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Button>
            <Button
              render={<a href="#como-funciona" />}
              variant="outline"
              size="lg"
              className="h-12 w-full rounded-xl border-border bg-card/40 px-7 text-base text-foreground backdrop-blur hover:bg-card hover:text-foreground sm:w-auto"
            >
              Ver como funciona
            </Button>
          </div>

          {/* selos de risco-zero + confiança */}
          <div
            className="lp-in mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground"
            style={{ '--in-delay': '380ms' } as React.CSSProperties}
          >
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-brand" /> {TRIAL_DURATION_DAYS} dias grátis, sem cartão
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="size-3.5 text-brand" /> Conexão oficial, sem senha
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-brand" /> Você no controle
            </span>
          </div>
        </div>

        {/* ----------------- VISUAL: console ----------------- */}
        <div className="lp-in relative z-10" style={{ '--in-delay': '220ms' } as React.CSSProperties}>
          <ProductConsole />
          {/* selo flutuante de IA */}
          <span
            aria-hidden
            className="animate-float absolute -left-3 -top-3 hidden items-center gap-1.5 rounded-full border border-iris/30 bg-card px-3 py-1.5 text-xs font-semibold text-iris shadow-lg sm:inline-flex"
          >
            <Sparkles className="size-3.5" /> IA estratégica
          </span>
        </div>
      </div>
    </section>
  );
}
