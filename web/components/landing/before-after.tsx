'use client';

import { useState } from 'react';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, Frown, Smile } from 'lucide-react';

// ============================================================
// BeforeAfter — comparação interativa por TOGGLE (W-24).
//   Segmented "Antes | Depois" + crossfade entre os dois estados. Toggle
//   (não slider arrastável) = ótimo no mobile. Altura estável p/ não pular.
//   Respeita reduced-motion.
// ============================================================

const ANTES = [
  'A tendência você descobre depois que ela esfriou.',
  'A semana sem post acontece quando o tempo aperta.',
  'Cada rede vira um retrabalho de formato.',
  'As métricas ficam paradas no painel.',
  'Ou tudo manual, ou nada sob controle.',
];

const DEPOIS = [
  'A pauta nasce do que está em alta nos últimos 7 dias.',
  'O calendário segue cheio, com ou sem o seu dia corrido.',
  'A mesma ideia chega adaptada a cada canal.',
  'Os números viram ajuste real na próxima estratégia.',
  'Você define o nível de automação por nota de qualidade.',
];

const STATES = [
  { key: 'antes', label: 'Antes', icon: Frown, items: ANTES },
  { key: 'depois', label: 'Depois', icon: Smile, items: DEPOIS },
];

export function BeforeAfter() {
  const reduce = useReducedMotion();
  const [active, setActive] = useState(1); // começa em "Depois" (mostra o valor)
  const state = STATES[active];

  return (
    <div className="mx-auto max-w-2xl">
      {/* toggle */}
      <div role="tablist" aria-label="Antes e depois" className="relative mx-auto grid w-full max-w-xs grid-cols-2 rounded-full border border-border/70 bg-card/50 p-1">
        <span
          aria-hidden
          className={`absolute inset-y-1 left-1 rounded-full transition-transform duration-300 ease-out ${active === 1 ? 'cta-gradient' : 'bg-muted'}`}
          style={{ width: 'calc((100% - 0.5rem) / 2)', transform: `translateX(calc(${active} * (100% + 0.25rem)))` }}
        />
        {STATES.map((s, i) => {
          const Icon = s.icon;
          const isActive = i === active;
          return (
            <button
              key={s.key}
              id={`ba-tab-${s.key}`}
              role="tab"
              aria-selected={isActive}
              aria-controls="ba-panel"
              onClick={() => setActive(i)}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${
                isActive ? (i === 1 ? 'text-brand-foreground' : 'text-foreground') : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="size-4" /> {s.label}
            </button>
          );
        })}
      </div>

      {/* painel */}
      <div
        id="ba-panel"
        role="tabpanel"
        aria-labelledby={`ba-tab-${state.key}`}
        className="mt-6 min-h-[260px] rounded-3xl border border-border/70 bg-card/40 p-6 sm:p-8"
      >
        <AnimatePresence mode="wait">
          <m.ul
            key={state.key}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: active === 1 ? 24 : -24 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: active === 1 ? -24 : 24 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col gap-3"
          >
            {state.items.map((item) => (
              <li key={item} className="flex items-start gap-3 text-sm">
                {active === 1 ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                ) : (
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                )}
                <span className={active === 1 ? 'font-medium text-foreground' : 'text-muted-foreground'}>{item}</span>
              </li>
            ))}
          </m.ul>
        </AnimatePresence>
      </div>
    </div>
  );
}
