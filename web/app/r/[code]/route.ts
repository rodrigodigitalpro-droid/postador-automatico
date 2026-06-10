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

/**
 * Hash estável do IP (sem guardar o IP cru). Vazio → null.
 * COM SALT secreto do servidor: sha256 puro de IPv4 é reversível por rainbow
 * table (~4 bi de entradas). O salt usa IP_HASH_SALT ou, na ausência, o
 * BETTER_AUTH_SECRET (já obrigatório no deploy) — nunca hash sem salt.
 */
function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const salt =
    process.env.IP_HASH_SALT ?? process.env.BETTER_AUTH_SECRET ?? '';
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

/**
 * Só http/https podem ser destino do 302. `new URL()` aceita `javascript:` e
 * `data:` — sem este guard, um destinationUrl malicioso viraria open redirect
 * para esquemas perigosos.
 */
function isSafeRedirectTarget(target: string): boolean {
  try {
    const url = new URL(target);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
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

  // Código desconhecido ou destino com protocolo não-http(s) → home.
  if (!target || !isSafeRedirectTarget(target)) {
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
