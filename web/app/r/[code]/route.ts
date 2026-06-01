import { NextRequest, NextResponse } from 'next/server';
import { randomUUID, createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { publications, linkClicks } from '@/db/schema';

// ============================================================
// REDIRECIONADOR DE CONVERSÃO: GET /r/<code>  (Fase 4)
//
// Link curto e limpo para colocar na bio / compartilhar. Cada acesso:
//   1. resolve o short code → publicação → trackedUrl (destino com UTMs);
//   2. registra o clique em link_clicks (best-effort, sem PII — ipHash);
//   3. faz 302 para o destino.
//
// Se o código não existir, redireciona para a home (degradação graciosa).
// ============================================================

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function homeUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? 'https://localhost:3000';
}

/** Hash estável do IP (sem guardar o IP cru). Vazio → null. */
function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;

  if (!code) {
    return NextResponse.redirect(homeUrl(), 302);
  }

  // Resolver short code → publicação.
  let target: string | null = null;
  let pub: { id: string; userId: string; socialAccountId: string } | null = null;
  try {
    const [row] = await db
      .select({
        id: publications.id,
        userId: publications.userId,
        socialAccountId: publications.socialAccountId,
        trackedUrl: publications.trackedUrl,
      })
      .from(publications)
      .where(eq(publications.shortCode, code))
      .limit(1);

    if (row?.trackedUrl) {
      target = row.trackedUrl;
      pub = {
        id: row.id,
        userId: row.userId,
        socialAccountId: row.socialAccountId,
      };
    }
  } catch (err) {
    console.error('[r/code] falha ao resolver short code', code, err);
  }

  // Código desconhecido → home.
  if (!target) {
    return NextResponse.redirect(homeUrl(), 302);
  }

  // Registrar clique (best-effort — nunca bloqueia o redirect).
  try {
    const xff = req.headers.get('x-forwarded-for');
    const ip = xff ? xff.split(',')[0]?.trim() ?? null : null;
    await db.insert(linkClicks).values({
      id: randomUUID(),
      shortCode: code,
      publicationId: pub?.id ?? null,
      userId: pub?.userId ?? null,
      socialAccountId: pub?.socialAccountId ?? null,
      referrer: req.headers.get('referer'),
      userAgent: req.headers.get('user-agent'),
      ipHash: hashIp(ip),
    });
  } catch (err) {
    console.error('[r/code] falha ao registrar clique', code, err);
  }

  return NextResponse.redirect(target, 302);
}
