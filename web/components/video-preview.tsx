'use client';

import React, { useState } from 'react';
import { X, Play, VideoOff } from 'lucide-react';

// ============================================================
// VIDEO PREVIEW (Reel 9:16)
// Miniatura com proporção 9:16 (poster + ícone play) clicável →
// lightbox estilo celular (max-h-[85vh] w-auto) com <video> em
// aspecto natural (sem object-cover). Espelha a UX do ImagePreview.
// ============================================================

interface VideoPreviewProps {
  url: string | null | undefined;
  poster?: string | null | undefined;
  className?: string;
}

export function VideoPreview({ url, poster, className }: VideoPreviewProps) {
  const [open, setOpen] = useState(false);

  if (!url) {
    return (
      <div
        className={`w-[108px] aspect-[9/16] flex-shrink-0 rounded-md overflow-hidden bg-muted flex items-center justify-center flex-col gap-1 ${className ?? ''}`}
      >
        <VideoOff className="size-8 text-muted-foreground" />
        <span className="text-xs text-muted-foreground text-center px-1">Sem vídeo</span>
      </div>
    );
  }

  return (
    <>
      {/* Miniatura clicável — container 9:16, poster com object-cover (container já é 9:16) */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`relative group w-[108px] aspect-[9/16] flex-shrink-0 rounded-md overflow-hidden border bg-black ${className ?? ''}`}
        aria-label="Assistir reel em tela cheia"
      >
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={poster}
            alt="Capa do reel"
            className="w-full h-full object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="w-full h-full bg-muted" />
        )}
        {/* Overlay com ícone de play */}
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/30 group-hover:bg-black/55 transition">
          <Play className="size-7 text-white drop-shadow-md fill-white" />
          <span className="text-[10px] text-white font-medium opacity-0 group-hover:opacity-100 transition">
            Assistir
          </span>
        </span>
      </button>

      {/* Lightbox estilo celular — vídeo em pé, sem cortes, sem distorção */}
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Player de reel"
        >
          <button
            type="button"
            className="absolute top-4 right-4 text-white/70 hover:text-white transition"
            onClick={() => setOpen(false)}
            aria-label="Fechar player"
          >
            <X className="size-7" />
          </button>
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video
            src={url}
            poster={poster ?? undefined}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-auto rounded-xl shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
