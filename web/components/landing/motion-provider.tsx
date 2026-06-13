'use client';

import { LazyMotion, domAnimation } from 'framer-motion';
import type { ReactNode } from 'react';

// ============================================================
// MotionProvider — ilha client única que carrega as features do
// Framer Motion via LazyMotion (W-24). Usamos o componente `m` (de
// 'framer-motion') em todas as ilhas → bundle enxuto (~15kb domAnimation:
// animate/variants/exit/gestures/whileInView). NÃO usamos layout/layoutId
// (precisaria de domMax, ~25kb) — o "pill" das abas é feito por posição
// medida. `strict` trava o uso acidental de motion.* (que anularia o
// code-splitting). Envolve o conteúdo da LP; o page.tsx segue Server Component.
// ============================================================

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domAnimation} strict>
      {children}
    </LazyMotion>
  );
}

/** Curva de saída suave padrão da LP (easeOutExpo-like). */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
