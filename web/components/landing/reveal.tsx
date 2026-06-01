'use client';

import { useEffect, useRef, type ElementType, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

// ============================================================
// Reveal — micro client component de scroll-reveal.
// Usa IntersectionObserver (leve, sem libs). Anima uma única vez.
// Respeita prefers-reduced-motion via CSS ([data-reveal] em globals.css).
// ============================================================

interface RevealProps {
  children: ReactNode;
  className?: string;
  /** Atraso da animação em ms (efeito stagger). */
  delay?: number;
  /** Elemento HTML a renderizar (default: div). */
  as?: ElementType;
}

export function Reveal({ children, className, delay = 0, as: Tag = 'div' }: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    // Se o usuário prefere menos movimento, mostra imediatamente.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.classList.add('is-visible');
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      data-reveal=""
      className={cn(className)}
      style={delay ? ({ '--reveal-delay': `${delay}ms` } as React.CSSProperties) : undefined}
    >
      {children}
    </Tag>
  );
}
