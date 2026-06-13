'use client';

import { useRef, useState } from 'react';
import { m, AnimatePresence, useScroll, useMotionValueEvent, useReducedMotion } from 'framer-motion';
import type { IconType } from 'react-icons';
import {
  BarChart3,
  CalendarCheck,
  ClipboardList,
  Radar,
  Target,
  UserSearch,
  Wand2,
} from 'lucide-react';
import { Reveal } from '@/components/landing/reveal';

// ============================================================
// HowItWorks — narrativa STICKY (W-24).
//   Desktop: coluna de passos rolável + coluna do mockup FIXA (sticky) que
//   troca de estado conforme o passo ativo (derivado do progresso de scroll,
//   sem sequestrar o scroll). Mobile: sequência vertical leve (reveal on
//   scroll, sem sticky). Respeita reduced-motion (crossfade vira corte).
// ============================================================

type Step = { icon: IconType; title: string; description: string };

const STEPS: Step[] = [
  { icon: ClipboardList, title: 'Briefing inteligente', description: 'A IA entrevista sua marca e capta posicionamento, voz, público e objetivos.' },
  { icon: UserSearch, title: 'Análise de perfil e autoridade', description: 'Avalia seus perfis atuais e identifica onde sua autoridade pode crescer.' },
  { icon: Radar, title: 'Pesquisa de tendências', description: 'Varre o que está em alta nos últimos 7 dias dentro do seu nicho.' },
  { icon: Target, title: 'Criação da estratégia', description: 'Define linha editorial, frequência, formatos e temas com intenção.' },
  { icon: Wand2, title: 'Geração dos conteúdos', description: 'Cria os posts já adaptados ao formato nativo de cada rede.' },
  { icon: CalendarCheck, title: 'Aprovação e agendamento', description: 'Você aprova no modo que escolher; o calendário encaixa no melhor horário.' },
  { icon: BarChart3, title: 'Publicação e análise', description: 'Publica nos canais, coleta métricas e realimenta a próxima estratégia.' },
];

/** Visual do passo ativo (coluna sticky no desktop). */
function StepVisual({ index }: { index: number }) {
  const step = STEPS[index];
  const Icon = step.icon;
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-brand/12 text-brand">
          <Icon className="size-6" />
        </span>
        <div>
          <p className="text-[0.7rem] font-semibold uppercase tracking-wider text-iris">
            Passo {index + 1} de {STEPS.length}
          </p>
          <h3 className="font-heading text-lg font-semibold text-foreground">{step.title}</h3>
        </div>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{step.description}</p>

      {/* mini-UI representativa do passo */}
      <div className="mt-2 flex-1 rounded-xl border border-border/60 bg-background/40 p-4">
        {index === 0 && (
          <div className="flex flex-col gap-2">
            {['Nicho', 'Tom de voz', 'Objetivo', 'Diferenciais'].map((k, i) => (
              <div key={k} className="flex items-center justify-between rounded-lg border border-border/50 bg-card/40 px-3 py-1.5">
                <span className="text-[0.7rem] text-muted-foreground">{k}</span>
                <span className={`h-2 rounded ${i < 3 ? 'w-20 bg-brand/40' : 'w-10 bg-foreground/15'}`} />
              </div>
            ))}
          </div>
        )}
        {index === 1 && (
          <div className="flex flex-col gap-3">
            {[['Autoridade', 72], ['Consistência', 41], ['Engajamento', 58]].map(([l, v]) => (
              <div key={l as string}>
                <div className="mb-1 flex justify-between text-[0.7rem] text-muted-foreground">
                  <span>{l}</span><span>{v}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted">
                  <div className="cta-gradient h-full rounded-full" style={{ width: `${v}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
        {index === 2 && (
          <div className="flex flex-col gap-2">
            {[['Lançamento em alta', '+92%'], ['Debate do nicho', '+61%'], ['Data sazonal', '+44%']].map(([t, g]) => (
              <div key={t} className="flex items-center justify-between rounded-lg border border-iris/25 bg-iris/[0.06] px-3 py-1.5 text-xs">
                <span className="flex items-center gap-2 text-foreground/85"><span className="size-1.5 rounded-full bg-iris" />{t}</span>
                <span className="font-semibold text-iris">{g}</span>
              </div>
            ))}
          </div>
        )}
        {index === 3 && (
          <div className="grid grid-cols-2 gap-2">
            {['Educar', 'Autoridade', 'Prova', 'Oferta'].map((p, i) => (
              <div key={p} className="rounded-lg border border-border/50 bg-card/40 p-2.5">
                <span className="text-[0.7rem] font-medium text-foreground">{p}</span>
                <div className="mt-1.5 h-1 rounded-full bg-brand/40" style={{ width: `${50 + i * 12}%` }} />
              </div>
            ))}
          </div>
        )}
        {index === 4 && (
          <div className="flex flex-col gap-2">
            <div className="space-y-1.5">
              <div className="h-2.5 w-11/12 rounded bg-foreground/15" />
              <div className="h-2.5 w-full rounded bg-foreground/15" />
              <div className="h-2.5 w-3/5 rounded bg-brand/30" />
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {['Reel', 'Carrossel', 'Imagem'].map((c) => (
                <span key={c} className="rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 text-[0.65rem] font-medium text-brand">{c}</span>
              ))}
            </div>
          </div>
        )}
        {index === 5 && (
          <div className="flex flex-col gap-1.5">
            {[['Rascunho', 'rascunho'], ['Em revisão', 'aprovação'], ['Agendado · qua 19h', 'agendado']].map(([t, s], i) => (
              <div key={t} className="flex items-center justify-between rounded-lg border border-border/50 bg-card/40 px-3 py-1.5">
                <span className="text-xs text-foreground/85">{t}</span>
                <span className={`rounded-full px-2 py-0.5 text-[0.6rem] font-medium ${i === 2 ? 'bg-brand/15 text-brand' : 'bg-muted text-muted-foreground'}`}>{s}</span>
              </div>
            ))}
          </div>
        )}
        {index === 6 && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-3 gap-2">
              {[['48.2k', 'Alcance'], ['6.8%', 'Engaj.'], ['+1.2k', 'Segu.']].map(([v, l]) => (
                <div key={l}>
                  <p className="font-heading text-base font-bold tracking-tight text-foreground tabular-nums">{v}</p>
                  <p className="text-[0.6rem] text-muted-foreground">{l}</p>
                </div>
              ))}
            </div>
            <div className="flex h-10 items-end gap-1.5">
              {[40, 55, 48, 70, 62, 84].map((h, i) => (
                <span key={i} className="flex-1 rounded-sm bg-gradient-to-t from-brand/30 to-brand/80" style={{ height: `${h}%` }} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function HowItWorks() {
  const ref = useRef<HTMLDivElement | null>(null);
  const reduce = useReducedMotion();
  const [active, setActive] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });

  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    const next = Math.min(STEPS.length - 1, Math.max(0, Math.floor(p * STEPS.length)));
    setActive(next);
  });

  return (
    <>
      {/* ---------- DESKTOP: narrativa sticky ---------- */}
      <div ref={ref} className="relative hidden lg:block" style={{ height: `${STEPS.length * 62}vh` }}>
        <div className="sticky top-24 grid grid-cols-2 gap-10">
          {/* coluna de passos */}
          <div className="flex flex-col justify-center gap-3 py-8">
            {STEPS.map((step, i) => {
              const StepIcon = step.icon;
              const isActive = i === active;
              return (
                <button
                  key={step.title}
                  type="button"
                  aria-current={isActive}
                  onClick={() =>
                    document.getElementById(`hiw-step-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                  }
                  className="flex items-start gap-3 rounded-xl border p-3 text-left transition-all duration-300"
                  style={{
                    opacity: isActive ? 1 : 0.45,
                    borderColor: isActive ? 'color-mix(in oklch, var(--brand) 40%, transparent)' : 'transparent',
                    background: isActive ? 'color-mix(in oklch, var(--brand) 6%, transparent)' : 'transparent',
                    transform: isActive ? 'scale(1.01)' : 'scale(1)',
                  }}
                >
                  <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${isActive ? 'bg-brand/15 text-brand' : 'bg-muted text-muted-foreground'}`}>
                    <StepIcon className="size-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-foreground">{i + 1}. {step.title}</span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{step.description}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* coluna do mockup (fixa) */}
          <div className="flex items-center">
            <div className="border-gradient glow-cyan relative h-[400px] w-full overflow-hidden rounded-2xl bg-card/70 p-6 backdrop-blur-sm">
              <AnimatePresence mode="wait">
                <m.div
                  key={active}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14, filter: 'blur(2px)' }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -10, filter: 'blur(2px)' }}
                  transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full"
                >
                  <StepVisual index={active} />
                </m.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
        {/* âncoras invisíveis para o clique nos passos (rolar até o trecho) */}
        <div className="pointer-events-none absolute inset-0 -z-10">
          {STEPS.map((_, i) => (
            <span key={i} id={`hiw-step-${i}`} className="block" style={{ position: 'absolute', top: `${(i / STEPS.length) * 100}%` }} />
          ))}
        </div>
      </div>

      {/* ---------- MOBILE: sequência vertical leve ---------- */}
      <div className="flex flex-col gap-4 lg:hidden">
        {STEPS.map((step, i) => {
          const StepIcon = step.icon;
          return (
            <Reveal key={step.title} delay={(i % 2) * 80} dir={i % 2 === 0 ? 'left' : 'right'}>
              <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-card/50 p-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-brand/30 bg-background text-brand">
                  <StepIcon className="size-5" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{i + 1}. {step.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{step.description}</p>
                </div>
              </div>
            </Reveal>
          );
        })}
      </div>
    </>
  );
}
