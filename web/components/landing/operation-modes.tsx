'use client';

import { useState } from 'react';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Hand, ShieldCheck, Zap, Check } from 'lucide-react';

// ============================================================
// OperationModes — segmented control animado (W-24).
//   Pill deslizante (transform translateX, sem layoutId → bundle enxuto) +
//   crossfade do painel (AnimatePresence). Trocar o modo atualiza descrição,
//   fluxo de aprovação, autonomia e controles, sem reload. Respeita
//   reduced-motion (crossfade vira troca instantânea).
// ============================================================

type Mode = {
  key: string;
  label: string;
  icon: typeof Hand;
  desc: string;
  flow: string[];
  autonomy: number;
  controls: string[];
};

const MODES: Mode[] = [
  {
    key: 'auto',
    label: 'Automático',
    icon: Zap,
    desc: 'A IA cria, avalia e publica sozinha o que passa na sua régua de qualidade. Você acompanha pelos relatórios.',
    flow: ['Gera', 'Avalia', 'Publica'],
    autonomy: 100,
    controls: ['Régua de qualidade', 'Agenda e horários', 'Redes de destino'],
  },
  {
    key: 'semi',
    label: 'Semiautomático',
    icon: ShieldCheck,
    desc: 'Cada post recebe uma nota. Acima do limite que você definir, publica sozinho; abaixo, espera sua revisão.',
    flow: ['Gera', 'Nota 0–100', 'Você decide', 'Publica'],
    autonomy: 65,
    controls: ['Nota mínima', 'Fila de aprovação', 'Edição rápida'],
  },
  {
    key: 'manual',
    label: 'Manual',
    icon: Hand,
    desc: 'Nada vai ao ar sem o seu OK. A IA entrega tudo pronto; você revisa, ajusta e publica quando quiser.',
    flow: ['Gera', 'Você revisa', 'Você publica'],
    autonomy: 0,
    controls: ['Aprovação total', 'Edição completa', 'Reagendamento'],
  },
];

export function OperationModes() {
  const reduce = useReducedMotion();
  const [active, setActive] = useState(0);
  const mode = MODES[active];

  return (
    <div className="mx-auto max-w-3xl">
      {/* segmented control */}
      <div
        role="tablist"
        aria-label="Modos de publicação"
        className="relative grid grid-cols-3 rounded-xl border border-border/70 bg-card/50 p-1"
      >
        <span
          aria-hidden
          className="cta-gradient absolute inset-y-1 left-1 rounded-lg transition-transform duration-300 ease-out"
          style={{ width: 'calc((100% - 0.5rem) / 3)', transform: `translateX(calc(${active} * (100% + 0.25rem)))` }}
        />
        {MODES.map((mItem, i) => {
          const Icon = mItem.icon;
          const isActive = i === active;
          return (
            <button
              key={mItem.key}
              id={`mode-tab-${mItem.key}`}
              role="tab"
              aria-selected={isActive}
              aria-controls="mode-panel"
              onClick={() => setActive(i)}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                isActive ? 'text-brand-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="size-4" />
              <span className="hidden sm:inline">{mItem.label}</span>
            </button>
          );
        })}
      </div>

      {/* painel (crossfade) */}
      <div
        id="mode-panel"
        role="tabpanel"
        aria-labelledby={`mode-tab-${mode.key}`}
        className="mt-5 min-h-[230px] rounded-2xl border border-border/70 bg-card/40 p-6"
      >
        <AnimatePresence mode="wait">
          <m.div
            key={mode.key}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="text-sm leading-relaxed text-foreground/90">{mode.desc}</p>

            {/* fluxo de aprovação */}
            <div className="mt-5">
              <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">Fluxo</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {mode.flow.map((f, i) => (
                  <span key={f} className="flex items-center gap-1.5">
                    <span className="rounded-full border border-brand/25 bg-brand/10 px-2.5 py-1 text-xs font-medium text-brand">{f}</span>
                    {i < mode.flow.length - 1 && <span className="text-muted-foreground/50">→</span>}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              {/* autonomia */}
              <div>
                <div className="mb-1.5 flex justify-between text-[0.7rem] text-muted-foreground">
                  <span>Autonomia da plataforma</span>
                  <span className="font-semibold text-foreground">{mode.autonomy}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <m.div
                    className="cta-gradient h-full rounded-full"
                    initial={false}
                    animate={{ width: `${mode.autonomy}%` }}
                    transition={{ duration: reduce ? 0 : 0.4, ease: 'easeOut' }}
                  />
                </div>
              </div>
              {/* controles disponíveis */}
              <ul className="flex flex-col gap-1.5">
                {mode.controls.map((c) => (
                  <li key={c} className="flex items-center gap-2 text-xs text-foreground/85">
                    <Check className="size-3.5 shrink-0 text-brand" /> {c}
                  </li>
                ))}
              </ul>
            </div>
          </m.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
