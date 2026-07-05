'use client';

import { useEffect, useRef, useState } from 'react';
import { m, AnimatePresence, useInView, useReducedMotion } from 'framer-motion';
import type { IconType } from 'react-icons';
import { SiInstagram, SiThreads, SiTiktok, SiYoutubeshorts } from 'react-icons/si';
import { FaLinkedinIn } from 'react-icons/fa6';
import {
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Radar,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  type Platform,
} from '@/lib/platforms';

// ============================================================
// ProductConsole — DEMO AUTOMÁTICA EM LOOP (W-24).
//   Mostra a UI real executando o pipeline ponta a ponta em ~12s:
//   briefing → análise → tendências → geração → agendamento →
//   publicação → métricas. Cada etapa troca o painel central (crossfade
//   com blur sutil), avança a trilha de 7 passos e exibe UM indicador
//   funcional. Pausa fora da tela, com aba inativa e em reduced-motion
//   (mostra o estado final estático). Anima transform/opacity + um blur(2px)
//   curtíssimo no crossfade (técnica de máscara; impacto desprezível).
//   É uma PRÉVIA ilustrativa do painel (rotulada como tal).
// ============================================================

// D1 (M-108) — a demo só mostra as redes com publicação oficial LIBERADA
// ('ready' em platforms.ts). TikTok/LinkedIn ('credential') não entram, para o
// mock não sugerir publicação que o motor ainda não faz.
const PLATFORM_ICON: Partial<Record<Platform, IconType>> = {
  instagram: SiInstagram,
  threads: SiThreads,
  youtube: SiYoutubeshorts,
  tiktok: SiTiktok,
  linkedin: FaLinkedinIn,
};

const PLATFORMS: { name: string; Icon: IconType }[] = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'ready' && PLATFORM_ICON[p],
).map((p) => ({ name: PLATFORM_LABEL[p], Icon: PLATFORM_ICON[p]! }));

type Stage = {
  indicator: string;
  icon: IconType;
  tone: 'cyan' | 'violet' | 'ok';
};

const STAGES: Stage[] = [
  { indicator: 'Briefing recebido', icon: ClipboardList, tone: 'violet' },
  { indicator: 'Analisando perfil e autoridade', icon: Loader2, tone: 'cyan' },
  { indicator: 'Analisando tendências', icon: Radar, tone: 'violet' },
  { indicator: 'Conteúdo gerado', icon: Sparkles, tone: 'cyan' },
  { indicator: 'Post agendado', icon: CalendarCheck, tone: 'cyan' },
  { indicator: 'Publicado nas redes conectadas', icon: Send, tone: 'ok' },
  { indicator: 'Métricas atualizadas', icon: BarChart3, tone: 'ok' },
];

const STAGE_MS = 1750;
const WEEK = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const SCHEDULED = [true, true, false, true, true, true, false];
const BARS = [38, 52, 44, 67, 59, 81, 74];

const toneText: Record<Stage['tone'], string> = {
  cyan: 'text-brand',
  violet: 'text-iris',
  ok: 'text-brand',
};

const fade = {
  initial: { opacity: 0, y: 10, filter: 'blur(2px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: -8, filter: 'blur(2px)' },
};

/** Painel central por estágio. */
function StagePanel({ index }: { index: number }) {
  if (index === 0) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-xs font-medium text-muted-foreground">Briefing da marca</p>
        {[
          ['Nicho', 'Inteligência artificial'],
          ['Tom de voz', 'Direto e didático'],
          ['Objetivo', 'Autoridade + leads'],
        ].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between rounded-lg border border-border/60 bg-background/40 px-3 py-2">
            <span className="text-[0.7rem] text-muted-foreground">{k}</span>
            <span className="text-xs font-medium text-foreground">{v}</span>
          </div>
        ))}
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-4">
        <Loader2 className="size-7 animate-spin text-brand" />
        <p className="text-sm text-muted-foreground">Lendo perfil, autoridade e concorrência…</p>
        <div className="h-1.5 w-3/4 overflow-hidden rounded-full bg-muted">
          <div className="cta-gradient h-full w-2/3 rounded-full" />
        </div>
      </div>
    );
  }
  if (index === 2) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Em alta no nicho · 7 dias</p>
        {[
          ['Lançamento em alta', '+92%'],
          ['Debate do nicho', '+61%'],
          ['Data sazonal', '+44%'],
        ].map(([t, g]) => (
          <div key={t} className="flex items-center justify-between rounded-lg border border-iris/25 bg-iris/[0.06] px-3 py-2">
            <span className="flex items-center gap-2 text-xs text-foreground/85">
              <span className="size-1.5 rounded-full bg-iris" /> {t}
            </span>
            <span className="text-xs font-semibold text-iris">{g}</span>
          </div>
        ))}
      </div>
    );
  }
  if (index === 3) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-xs font-medium text-muted-foreground">Rascunho gerado</p>
        <div className="space-y-1.5">
          <div className="h-2.5 w-11/12 rounded bg-foreground/15" />
          <div className="h-2.5 w-full rounded bg-foreground/15" />
          <div className="h-2.5 w-4/5 rounded bg-foreground/15" />
          <div className="h-2.5 w-2/3 rounded bg-brand/30" />
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {['Reel', 'Legenda', '#hashtags', 'Trilha em alta'].map((c) => (
            <span key={c} className="rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 text-[0.65rem] font-medium text-brand">
              {c}
            </span>
          ))}
        </div>
      </div>
    );
  }
  if (index === 4) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Encaixado no melhor horário</p>
        <div className="flex items-center justify-between gap-1">
          {WEEK.map((d, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-[0.6rem] text-muted-foreground">{d}</span>
              <span
                className={`flex h-7 w-full items-center justify-center rounded-md border text-[0.55rem] ${
                  i === 3
                    ? 'animate-pulse border-brand bg-brand/20 text-brand'
                    : SCHEDULED[i]
                      ? 'border-brand/40 bg-brand/10 text-brand'
                      : 'border-border/60 text-muted-foreground/40'
                }`}
              >
                {i === 3 ? '19h' : SCHEDULED[i] ? '●' : ''}
              </span>
            </div>
          ))}
        </div>
        <p className="text-[0.7rem] text-muted-foreground">Quarta · 19h — pico de engajamento do nicho</p>
      </div>
    );
  }
  if (index === 5) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-3">
        <CheckCircle2 className="size-9 text-brand" />
        <p className="text-sm font-medium text-foreground">Publicado nas redes conectadas</p>
        <div className="flex items-center gap-3 text-muted-foreground">
          {PLATFORMS.map(({ name, Icon }) => (
            <Icon key={name} className="size-4" title={name} aria-hidden />
          ))}
        </div>
      </div>
    );
  }
  // index === 6 — métricas
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        {[
          ['48.2k', 'Alcance'],
          ['6.8%', 'Engajamento'],
          ['+1.240', 'Seguidores'],
        ].map(([v, l]) => (
          <div key={l}>
            <p className="font-heading text-lg font-bold tracking-tight text-foreground tabular-nums">{v}</p>
            <p className="text-[0.6rem] leading-tight text-muted-foreground">{l}</p>
          </div>
        ))}
      </div>
      <div className="flex h-12 items-end gap-1.5">
        {BARS.map((h, i) => (
          <m.span
            key={i}
            className="flex-1 origin-bottom rounded-sm bg-gradient-to-t from-brand/30 to-brand/80"
            initial={{ scaleY: 0.1 }}
            animate={{ scaleY: h / 100 }}
            transition={{ duration: 0.5, delay: i * 0.06, ease: 'easeOut' }}
            style={{ height: '100%' }}
          />
        ))}
      </div>
    </div>
  );
}

export function ProductConsole() {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.35 });
  const reduce = useReducedMotion();
  const [tabActive, setTabActive] = useState(true);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const onVis = () => setTabActive(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const shouldRun = inView && tabActive && !reduce;

  useEffect(() => {
    if (reduce) {
      setIndex(STAGES.length - 1); // estado final estático
      return;
    }
    if (!shouldRun) return;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % STAGES.length);
    }, STAGE_MS);
    return () => clearInterval(id);
  }, [shouldRun, reduce]);

  const stage = STAGES[index];
  const StageIcon = stage.icon;

  return (
    <div ref={ref} className="relative">
      <div
        aria-hidden
        className="animate-console-glow pointer-events-none absolute -inset-8 -z-10 rounded-[2.5rem] bg-[radial-gradient(55%_55%_at_70%_25%,color-mix(in_oklch,var(--brand)_40%,transparent),transparent_70%),radial-gradient(45%_45%_at_20%_85%,color-mix(in_oklch,var(--iris)_38%,transparent),transparent_70%)] blur-2xl"
      />

      <div className="border-gradient glow-cyan relative overflow-hidden rounded-2xl bg-card/80 backdrop-blur-sm">
        {/* barra de janela + indicador funcional ativo */}
        <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-brand/70" />
          <span className="size-2.5 rounded-full bg-iris/60" />
          <span className="size-2.5 rounded-full bg-muted-foreground/30" />
          <AnimatePresence mode="wait">
            <m.span
              key={index}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2 }}
              className={`ml-2 inline-flex items-center gap-1.5 text-[0.72rem] font-medium ${toneText[stage.tone]}`}
            >
              <StageIcon className={`size-3.5 ${index === 1 ? 'animate-spin' : ''}`} />
              {stage.indicator}
            </m.span>
          </AnimatePresence>
          <span className="ml-auto rounded-full border border-border/70 px-2 py-0.5 text-[0.55rem] font-medium uppercase tracking-wider text-muted-foreground">
            prévia
          </span>
        </div>

        <div className="p-4 sm:p-5">
          {/* trilha de 7 passos */}
          <div className="mb-4 flex items-center gap-1.5">
            {STAGES.map((_, i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-full transition-colors duration-300 ${
                  i < index ? 'bg-brand/60' : i === index ? 'cta-gradient' : 'bg-muted'
                }`}
              />
            ))}
          </div>

          {/* painel central (crossfade por estágio) */}
          <div className="min-h-[168px] rounded-xl border border-border/70 bg-background/40 p-4">
            <AnimatePresence mode="wait">
              <m.div
                key={index}
                variants={fade}
                initial="initial"
                animate="animate"
                exit="exit"
                transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              >
                <StagePanel index={index} />
              </m.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
