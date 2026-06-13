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
  /** Direção da entrada (variedade por seção, linguagem consistente). */
  dir?: 'up' | 'left' | 'right' | 'scale';
}

export function Reveal({ children, className, delay = 0, as: Tag = 'div', dir = 'up' }: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    // Reduced-motion (ou ausência de IntersectionObserver): não escondemos
    // nada. O CSS só oculta elementos com .reveal-ready — que não adicionamos
    // aqui —, então o conteúdo permanece imediatamente visível.
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    // A partir daqui o JS assume: marcamos como "pronto para animar" (o que
    // ativa o estado oculto via CSS) e revelamos ao entrar na viewport.
    node.classList.add('reveal-ready');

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
      data-reveal-dir={dir}
      className={cn(className)}
      style={delay ? ({ '--reveal-delay': `${delay}ms` } as React.CSSProperties) : undefined}
    >
      {children}
    </Tag>
  );
}
