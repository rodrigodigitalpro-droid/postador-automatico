'use client';

import { useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import { SiInstagram, SiThreads, SiTiktok, SiYoutubeshorts } from 'react-icons/si';
import { FaLinkedinIn } from 'react-icons/fa6';
import { Radar, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react';

// ============================================================
// ProductConsole — mockup "central de estratégia" (W-23)
//   Hero visual premium feito 100% em CSS/SVG (zero vídeo, zero imagem
//   pesada → ótimo LCP em tráfego pago). Mostra o produto como um
//   ESTRATEGISTA: status de publicação ciclando (gera → avalia → publica),
//   radar de tendências, métricas com count-up e uma faixa de calendário.
//   É uma PRÉVIA ilustrativa do painel (rotulada como tal — não é dado real).
//   Todo movimento respeita prefers-reduced-motion.
// ============================================================

const PLATFORMS: { name: string; Icon: IconType }[] = [
  { name: 'Instagram', Icon: SiInstagram },
  { name: 'Threads', Icon: SiThreads },
  { name: 'YouTube Shorts', Icon: SiYoutubeshorts },
  { name: 'TikTok', Icon: SiTiktok },
  { name: 'LinkedIn', Icon: FaLinkedinIn },
];

const STATUS_CYCLE = [
  { label: 'Pesquisando tendências…', icon: Radar, tone: 'violet' as const, pct: 28 },
  { label: 'Gerando conteúdo…', icon: Sparkles, tone: 'cyan' as const, pct: 62 },
  { label: 'Avaliando qualidade · 92/100', icon: ShieldCheck, tone: 'cyan' as const, pct: 88 },
  { label: 'Publicado nas 5 redes', icon: TrendingUp, tone: 'ok' as const, pct: 100 },
];

const METRICS = [
  { label: 'Alcance', value: 48200, suffix: '', fmt: 'k' as const },
  { label: 'Engajamento', value: 6.8, suffix: '%', fmt: 'dec' as const },
  { label: 'Novos seguidores', value: 1240, suffix: '', fmt: 'plus' as const },
];

const BARS = [38, 52, 44, 67, 59, 81, 74];
const WEEK = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
// Quais dias têm post agendado (ilustrativo).
const SCHEDULED = [true, true, false, true, true, true, false];

function prefersReduced(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Count-up suave, dispara quando o console entra na viewport. */
function useCountUp(target: number, run: boolean, durationMs = 1400): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (prefersReduced()) {
      setValue(target);
      return;
    }
    let raf = 0;
    let start = 0;
    const tick = (ts: number) => {
      if (!start) start = ts;
      const p = Math.min(1, (ts - start) / durationMs);
      // ease-out cubic
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, run, durationMs]);
  return value;
}

function formatMetric(raw: number, fmt: 'k' | 'dec' | 'plus'): string {
  if (fmt === 'k') return `${(raw / 1000).toFixed(1)}k`;
  if (fmt === 'dec') return raw.toFixed(1);
  return `+${Math.round(raw).toLocaleString('pt-BR')}`;
}

export function ProductConsole() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  // Dispara animações ao entrar na viewport (uma vez).
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setInView(true);
            obs.unobserve(e.target);
          }
        }
      },
      { threshold: 0.3 },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  // Ciclo do status de publicação (pausa em reduced-motion no estado final).
  useEffect(() => {
    if (!inView) return;
    if (prefersReduced()) {
      setStepIndex(STATUS_CYCLE.length - 1);
      return;
    }
    const id = setInterval(() => {
      setStepIndex((i) => (i + 1) % STATUS_CYCLE.length);
    }, 2200);
    return () => clearInterval(id);
  }, [inView]);

  const m0 = useCountUp(METRICS[0].value, inView);
  const m1 = useCountUp(METRICS[1].value, inView);
  const m2 = useCountUp(METRICS[2].value, inView);
  const metricValues = [m0, m1, m2];

  const step = STATUS_CYCLE[stepIndex];
  const StepIcon = step.icon;
  const toneClass =
    step.tone === 'ok'
      ? 'text-brand'
      : step.tone === 'violet'
        ? 'text-iris'
        : 'text-brand';

  return (
    <div ref={ref} className="relative">
      {/* halo atrás do console */}
      <div
        aria-hidden
        className="animate-console-glow pointer-events-none absolute -inset-8 -z-10 rounded-[2.5rem] bg-[radial-gradient(55%_55%_at_70%_25%,color-mix(in_oklch,var(--brand)_40%,transparent),transparent_70%),radial-gradient(45%_45%_at_20%_85%,color-mix(in_oklch,var(--iris)_38%,transparent),transparent_70%)] blur-2xl"
      />

      {/* moldura do app */}
      <div className="border-gradient glow-cyan relative overflow-hidden rounded-2xl bg-card/80 backdrop-blur-sm">
        {/* barra de janela */}
        <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-brand/70" />
          <span className="size-2.5 rounded-full bg-iris/60" />
          <span className="size-2.5 rounded-full bg-muted-foreground/30" />
          <span className="ml-2 inline-flex items-center gap-1.5 text-[0.7rem] font-medium text-muted-foreground">
            Postador · central de estratégia
          </span>
          <span className="ml-auto rounded-full border border-border/70 px-2 py-0.5 text-[0.6rem] font-medium uppercase tracking-wider text-muted-foreground">
            prévia do painel
          </span>
        </div>

        <div className="grid gap-3 p-4 sm:p-5">
          {/* ---- linha 1: status de publicação (ciclando) ---- */}
          <div className="rounded-xl border border-border/70 bg-background/40 p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
                <span
                  className={`flex size-7 items-center justify-center rounded-lg bg-brand/12 ${toneClass}`}
                >
                  <StepIcon className="size-4" />
                </span>
                <span aria-live="polite" className="transition-opacity duration-300">
                  {step.label}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                {PLATFORMS.map(({ name, Icon }) => (
                  <span
                    key={name}
                    className="text-muted-foreground/70"
                    title={name}
                  >
                    <Icon className="size-3.5" aria-hidden />
                  </span>
                ))}
              </span>
            </div>
            {/* barra de progresso do ciclo */}
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="cta-gradient h-full rounded-full transition-[width] duration-700 ease-out"
                style={{ width: `${step.pct}%` }}
              />
            </div>
          </div>

          {/* ---- linha 2: tendências + métricas ---- */}
          <div className="grid gap-3 sm:grid-cols-5">
            {/* radar de tendências */}
            <div className="rounded-xl border border-border/70 bg-background/40 p-4 sm:col-span-2">
              <p className="mb-2.5 inline-flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-wider text-iris">
                <Radar className="size-3.5" /> Tendências · 7 dias
              </p>
              <ul className="flex flex-col gap-2">
                {['Lançamento em alta', 'Debate do nicho', 'Data sazonal'].map((t, i) => (
                  <li
                    key={t}
                    className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-iris" />
                      {t}
                    </span>
                    <span className="font-medium text-foreground/80">
                      {['+92%', '+61%', '+44%'][i]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* métricas + mini gráfico */}
            <div className="rounded-xl border border-border/70 bg-background/40 p-4 sm:col-span-3">
              <div className="grid grid-cols-3 gap-2">
                {METRICS.map((metric, i) => (
                  <div key={metric.label}>
                    <p className="font-heading text-lg font-bold tracking-tight text-foreground tabular-nums sm:text-xl">
                      {formatMetric(metricValues[i], metric.fmt)}
                      {metric.suffix}
                    </p>
                    <p className="text-[0.65rem] leading-tight text-muted-foreground">
                      {metric.label}
                    </p>
                  </div>
                ))}
              </div>
              {/* mini bar chart */}
              <div className="mt-3 flex h-12 items-end gap-1.5">
                {BARS.map((h, i) => (
                  <span
                    key={i}
                    className="flex-1 rounded-sm bg-gradient-to-t from-brand/30 to-brand/80 transition-[height] duration-700 ease-out"
                    style={{ height: inView ? `${h}%` : '8%' }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* ---- linha 3: faixa de calendário ---- */}
          <div className="rounded-xl border border-border/70 bg-background/40 p-4">
            <p className="mb-2.5 text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
              Calendário da semana
            </p>
            <div className="flex items-center justify-between gap-1.5">
              {WEEK.map((d, i) => (
                <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="text-[0.65rem] text-muted-foreground">{d}</span>
                  <span
                    className={`flex h-8 w-full items-center justify-center rounded-md border text-[0.6rem] ${
                      SCHEDULED[i]
                        ? 'border-brand/40 bg-brand/12 text-brand'
                        : 'border-border/60 bg-transparent text-muted-foreground/40'
                    }`}
                  >
                    {SCHEDULED[i] ? '●' : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
