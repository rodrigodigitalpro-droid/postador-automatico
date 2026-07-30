// W-27 — PWA MANIFEST (Next 15 App Router).
//
// Convenção nativa do Next 15: app/manifest.ts exporta um objeto MetadataRoute.Manifest.
// Permite "Adicionar à tela inicial" em iOS e Android sem loja de apps, custo zero,
// hospedado na mesma Vercel do plano gratuito.
//
// Cores: valores REAIS dos tokens Nebula (--background e --brand de globals.css).
// Convertidos de oklch pra hex pois o campo theme_color do manifest não aceita oklch.
// --background: oklch(0.151 0.02 269.2) ≈ #111827 (slate-900 profundo)
// --brand:      oklch(0.797 0.134 211.5) ≈ #22d3cb (ciano elétrico Nebula)

import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Postador Automático',
    short_name: 'Postador',
    description:
      'Seu estrategista digital automatizado — da estratégia ao post publicado.',
    start_url: '/dashboard',
    display: 'standalone',
    // background_color: tela de splash enquanto o app carrega.
    background_color: '#111827',
    // theme_color: cor da barra do sistema operacional (status bar no Android).
    theme_color: '#22d3cb',
    orientation: 'portrait',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
