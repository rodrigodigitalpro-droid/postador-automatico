import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { auth } from '@/lib/auth';
import { getUserAccess } from '@/lib/access';

// Inicia o OAuth do THREADS (v4.2 — M-26). Exige o caso de uso "Threads API"
// adicionado no app Meta (gera THREADS_APP_ID/THREADS_APP_SECRET próprios —
// ação F-12 do fundador). Mesmo padrão CSRF do fluxo do Instagram.

const OAUTH_STATE_COOKIE = 'th_oauth_state';
const THREADS_AUTH_BASE = 'https://threads.net/oauth/authorize';
const SCOPES = ['threads_basic', 'threads_content_publish'].join(',');

function getRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/threads/callback`;
}

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // PAYWALL (W-26): conectar conta exige plano ativo/trial válido.
  const { entitled } = await getUserAccess(session.user.id);
  if (!entitled) {
    return NextResponse.redirect(new URL('/billing?upgrade=connect', request.url));
  }

  const appId = process.env.THREADS_APP_ID;
  if (!appId) {
    // Credencial ainda não configurada (F-12) — volta com aviso.
    return NextResponse.redirect(
      new URL('/settings?conn=threads_config', request.url),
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
    client_id: appId,
    redirect_uri: getRedirectUri(),
    scope: SCOPES,
    response_type: 'code',
    state,
  });

  return NextResponse.redirect(`${THREADS_AUTH_BASE}?${params.toString()}`);
}
