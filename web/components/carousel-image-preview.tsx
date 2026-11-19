'use client';

import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, X, Images, Maximize2 } from 'lucide-react';

// ============================================================
// CAROUSEL IMAGE PREVIEW
// Mostra os SLIDES PNG REAIS (do R2 — exatamente o que será publicado)
// como thumbnail clicável + lightbox em tela cheia com navegação.
// É o WYSIWYG de verdade: a mesma imagem que vai pro Instagram.
// ============================================================

interface CarouselImagePreviewProps {
  /** URLs públicas (R2) dos slides PNG, na ordem de publicação. */
  urls: string[];
  /**
   * M-109 #controle-de-marca — nº de slides de CONTEÚDO (textos da IA), sem o
   * slide de conversão que o motor appenda automaticamente. Usado só pra
   * rotular honestamente o último slide como "convite pra seguir" QUANDO ele
   * de fato foi appendado (urls = slides + 1). Ausente/incompatível → sem rótulo
   * (não arriscamos mentir em carrossel legado ou no teto de 10 sem follow-slide).
   */
  slideCount?: number;
  className?: string;
}

export function CarouselImagePreview({ urls, slideCount, className }: CarouselImagePreviewProps) {
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);

  if (urls.length === 0) return null;
  const safeIdx = Math.min(Math.max(0, idx), urls.length - 1);

  // M-109 — o último slide é o convite pra seguir SÓ quando o motor o appendou:
  // exatamente 1 imagem a mais que os textos (urls === slides + 1). Em carrossel
  // legado (sem follow-slide) ou no teto de 10 (follow pulado) as contagens batem
  // → nenhum rótulo, pra não mentir sobre o que a imagem realmente é.
  const hasFollowSlide =
    typeof slideCount === 'number' && slideCount > 0 && urls.length === slideCount + 1;
  const isFollowSlide = (i: number) => hasFollowSlide && i === urls.length - 1;

  const prev = () => setIdx((i) => Math.max(0, i - 1));
  const next = () => setIdx((i) => Math.min(urls.length - 1, i + 1));

  return (
    <>
      {/* Thumbnail do slide 1 — clicável para abrir em tamanho grande */}
      <button
        type="button"
        onClick={() => { setIdx(0); setOpen(true); }}
        className={`relative group w-full md:w-[150px] aspect-[4/5] rounded-md overflow-hidden border bg-muted ${className ?? ''}`}
        aria-label="Ver carrossel em tamanho grande"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={urls[0]} alt="Slide 1 do carrossel" className="w-full h-full object-cover" loading="lazy" decoding="async" />
        <span className="absolute top-1.5 right-1.5 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
          <Images className="size-3" /> {urls.length}
        </span>
        <span className="absolute inset-0 flex items-center justify-center gap-1 bg-black/0 group-hover:bg-black/45 text-white text-xs font-medium opacity-0 group-hover:opacity-100 transition">
          <Maximize2 className="size-4" /> Ver slides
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

          <div className="relative flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={urls[safeIdx]}
              alt={`Slide ${safeIdx + 1} de ${urls.length}`}
              className="max-h-[78vh] max-w-[90vw] w-auto rounded-xl object-contain shadow-2xl"
            />

            {/* M-109 — rótulo honesto do slide de conversão (só quando appendado). */}
            {isFollowSlide(safeIdx) && (
              <p className="mt-3 max-w-[90vw] text-center text-xs text-white/70">
                Último slide: convite pra seguir, adicionado automaticamente
              </p>
            )}

            <div className="mt-4 flex items-center gap-5 text-white">
              <button
                onClick={prev}
                disabled={safeIdx === 0}
                className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition"
                aria-label="Slide anterior"
              >
                <ChevronLeft className="size-8" />
              </button>
              <span className="text-sm tabular-nums font-medium">
                {safeIdx + 1} / {urls.length}
              </span>
              <button
                onClick={next}
                disabled={safeIdx === urls.length - 1}
                className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition"
                aria-label="Próximo slide"
              >
                <ChevronRight className="size-8" />
              </button>
            </div>

            {/* Pontos de paginação */}
            <div className="mt-2 flex items-center gap-1.5">
              {urls.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setIdx(i)}
                  className={`size-2 rounded-full transition ${i === safeIdx ? 'bg-white' : 'bg-white/35 hover:bg-white/60'}`}
                  aria-label={`Ir para o slide ${i + 1}`}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
