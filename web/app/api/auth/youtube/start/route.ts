import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { getUserAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { canAddAccount, toPlan } from '@/lib/plans';

// Inicia o OAuth do YOUTUBE (v4.2 — M-27) para upload de Shorts. Usa as
// MESMAS credenciais Google do login do painel; exige (F-13 do fundador):
//   1. redirect URI /api/auth/youtube/callback adicionada no Google Console
//   2. escopo youtube.upload habilitado na tela de consentimento
// access_type=offline + prompt=consent garantem o REFRESH TOKEN (o motor
// renova o acesso a cada publicação).

const OAUTH_STATE_COOKIE = 'yt_oauth_state';
const GOOGLE_AUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
].join(' ');

function getRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/youtube/callback`;
}

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // PAYWALL (W-26): conectar conta exige plano ativo/trial válido.
  const { entitled, subscription } = await getUserAccess(session.user.id);
  if (!entitled) {
    return NextResponse.redirect(new URL('/billing?upgrade=connect', request.url));
  }

  // D4 (M-108) — PRÉ-GATE DE UX do limite de contas (evita o round-trip OAuth).
  // O gate REAL fica no callback. YouTube é 1 conta por plataforma: se já há
  // canal YouTube ativo, é reconexão (sempre permitida). Sem conta prévia + no
  // teto = conta nova → bloqueia aqui.
  const userId = session.user.id;
  const [{ value: activeCount }] = await db
    .select({ value: count() })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)));
  const [existingYt] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, userId),
        eq(socialAccounts.platform, 'youtube'),
        eq(socialAccounts.isActive, true),
      ),
    )
    .limit(1);
  if (!existingYt && !canAddAccount(toPlan(subscription.plan), activeCount)) {
    return NextResponse.redirect(new URL('/billing?upgrade=accounts', request.url));
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.redirect(
      new URL('/settings?conn=youtube_config', request.url),
    );
  }

  const state = randomBytes(32).toString('hex');
  const cookieStore = await cookies();
  cookieStore.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 10,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return NextResponse.redirect(`${GOOGLE_AUTH_BASE}?${params.toString()}`);
}
