import { ImageResponse } from 'next/og';

// ============================================================
// W-54 — OG IMAGE ESTÁTICA da landing (e fallback de todo o site).
//
// Mesmo padrão do card de app/links/[handle]/opengraph-image.tsx: 1200x630,
// fundo Nebula, só cores hex, sem fontes externas nem mídia. Sem dados
// dinâmicos → o Next gera no build (estática, custo zero na Vercel).
// ============================================================

export const runtime = 'nodejs';
export const alt = 'Postador Automático — seu estrategista digital automatizado';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          height: '100%',
          padding: '0 96px',
          // Fundo Nebula (quase-preto azulado + halos ciano/violeta). Cor e
          // gradientes SEPARADOS: o Satori rejeita cor sólida dentro da lista
          // de background (quebra o prerender estático).
          backgroundColor: '#0b0f1a',
          backgroundImage:
            'radial-gradient(closest-side at 18% 10%, #0e7490 0%, transparent 60%), radial-gradient(closest-side at 82% 12%, #7c3aed 0%, transparent 60%)',
          color: '#f2f4f8',
          fontFamily: 'sans-serif',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 160,
            height: 160,
            borderRadius: 160,
            fontSize: 88,
            fontWeight: 700,
            color: '#0b1522',
            background: 'linear-gradient(135deg, #22d3ee 0%, #3b82f6 50%, #a78bfa 100%)',
          }}
        >
          P
        </div>
        <div style={{ marginTop: 40, fontSize: 68, fontWeight: 700 }}>Postador Automático</div>
        <div style={{ marginTop: 16, fontSize: 34, color: '#94a3b8' }}>
          Seu estrategista digital automatizado — da estratégia ao post publicado.
        </div>
      </div>
    ),
    size,
  );
}
