'use client';

import React, { useMemo } from 'react';
import {
  buildCarouselHtml,
  carouselSpecFromSlides,
  type CarouselFormat,
} from '@/lib/carousel-html';

// ============================================================
// CAROUSEL PREVIEW (client)
// Renderiza o carrossel premium interativo dentro de um <iframe>
// usando o MESMO gerador HTML do motor (WYSIWYG): o HTML aqui é o
// mesmo que o motor rasteriza em PNG na publicação.
// ============================================================

interface CarouselPreviewProps {
  /** Textos dos slides (já parseados do JSON da coluna `slides`). */
  slides: string[];
  /** Rótulo curto no topo (ex.: nicho). */
  kicker?: string;
  /** @handle exibido no slide de CTA. */
  handle?: string;
  /** Formato do carrossel; default 4:5 (feed). */
  format?: CarouselFormat;
  className?: string;
}

export function CarouselPreview({
  slides,
  kicker,
  handle,
  format = '4:5',
  className,
}: CarouselPreviewProps) {
  const html = useMemo(
    () => buildCarouselHtml(carouselSpecFromSlides(slides, { kicker, handle, format })),
    [slides, kicker, handle, format],
  );

  return (
    <div
      className={`w-full max-w-[280px] aspect-[4/5] rounded-md overflow-hidden border bg-muted ${className ?? ''}`}
    >
      <iframe
        title="Pré-visualização do carrossel"
        srcDoc={html}
        sandbox="allow-scripts"
        className="w-full h-full border-0"
      />
    </div>
  );
}
