'use client';

import React, { useState } from 'react';
import { X, Maximize2, ImageOff } from 'lucide-react';

// ============================================================
// IMAGE PREVIEW (W-40)
// Thumbnail da imagem ÚNICA (formato 'image') clicável → lightbox em tela
// cheia. WYSIWYG: a mesma imagem que vai pro Instagram, ampliável antes de
// aprovar (o carrossel já tinha isso via CarouselImagePreview).
// ============================================================

interface ImagePreviewProps {
  url: string | null | undefined;
  className?: string;
}

export function ImagePreview({ url, className }: ImagePreviewProps) {
  const [open, setOpen] = useState(false);

  if (!url) {
    return (
      <div
        className={`w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden bg-muted flex items-center justify-center flex-col gap-1 ${className ?? ''}`}
      >
        <ImageOff className="size-8 text-muted-foreground" />
        <span className="text-xs text-muted-foreground text-center">Sem imagem</span>
      </div>
    );
  }

  return (
    <>
      {/* Thumbnail clicável */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`relative group w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden border bg-muted ${className ?? ''}`}
        aria-label="Ver imagem em tamanho grande"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Preview do conteúdo" className="w-full h-full object-cover" loading="lazy" decoding="async" />
        <span className="absolute inset-0 flex items-center justify-center gap-1 bg-black/0 group-hover:bg-black/45 text-white text-xs font-medium opacity-0 group-hover:opacity-100 transition">
          <Maximize2 className="size-4" /> Ampliar
        </span>
      </button>

      {/* Lightbox em tela cheia */}
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <button
            className="absolute top-4 right-4 text-white/70 hover:text-white transition"
            onClick={() => setOpen(false)}
            aria-label="Fechar"
          >
            <X className="size-7" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt="Conteúdo ampliado"
            className="max-h-[88vh] max-w-[92vw] w-auto rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}
