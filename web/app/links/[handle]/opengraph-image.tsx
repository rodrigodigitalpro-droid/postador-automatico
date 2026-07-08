import { ImageResponse } from 'next/og';
import { getLinkPageData } from '@/lib/link-page';

// ============================================================
// M-114 #link-page — OG IMAGE da página de links pública.
//
// Card social (1200x630) com o monograma gradiente + nome + @handle sobre o
// fundo Nebula. Simples e autocontido (só cores hex, sem fontes externas nem
// mídia — o avatar público não é armazenado). Falha graciosa: se o handle não
// existir, a rota devolve o card genérico do Postador (nunca quebra).
// ============================================================

export const runtime = 'nodejs';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** Monograma (1ª letra) para o avatar do card. */
function monogram(source: string): string {
  const s = (source || '?').trim();
  return (s[0] ?? '?').toUpperCase();
}

type ImageProps = { params: Promise<{ handle: string }> };

export default async function OgImage({ params }: ImageProps) {
  const { handle } = await params;
  const data = await getLinkPageData(handle).catch(() => null);

  const name = data?.account.name ?? 'Postador Automático';
  const at = data?.account.handle ? `@${data.account.handle}` : 'links';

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
          // Fundo Nebula (quase-preto azulado + halos ciano/violeta).
          background:
            'radial-gradient(closest-side at 18% 10%, #0e7490 0%, transparent 60%), radial-gradient(closest-side at 82% 12%, #7c3aed 0%, transparent 60%), #0b0f1a',
          color: '#f2f4f8',
          fontFamily: 'sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 200,
            height: 200,
            borderRadius: 200,
            fontSize: 110,
            fontWeight: 700,
            color: '#0b1522',
            background: 'linear-gradient(135deg, #22d3ee 0%, #3b82f6 50%, #a78bfa 100%)',
          }}
        >
          {monogram(name)}
        </div>
        <div style={{ marginTop: 44, fontSize: 60, fontWeight: 700 }}>{name}</div>
        <div style={{ marginTop: 12, fontSize: 32, color: '#94a3b8' }}>{at}</div>
      </div>
    ),
    size,
  );
}
