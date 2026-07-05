import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { getUserAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { canAddAccount, toPlan } from '@/lib/plans';

// Inicia o OAuth do THREADS (v4.2 — M-26). Exige o caso de uso "Threads API"
// adicionado no app Meta (gera THREADS_APP_ID/THREADS_APP_SECRET próprios —
// ação F-12 do fundador). Mesmo padrão CSRF do fluxo do Instagram.

const OAUTH_STATE_COOKIE = 'th_oauth_state';
const THREADS_AUTH_BASE = 'https://threads.net/oauth/authorize';
// M-110 #threads-metrics — threads_manage_insights é OBRIGATÓRIO para o
// collect-insights ler /insights do Threads (views/likes/replies/reposts/
// quotes). Sem ele a API nega a coleta e a rede MAIS usada da conta não alimenta
// o loop de aprendizado. Contas conectadas ANTES desta mudança precisam
// RECONECTAR para conceder o novo escopo (a página de insights avisa quando a
// API negar por permissão — honesto e acionável).
const SCOPES = [
  'threads_basic',
  'threads_content_publish',
  'threads_manage_insights',
].join(',');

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
  const { entitled, subscription } = await getUserAccess(session.user.id);
  if (!entitled) {
    return NextResponse.redirect(new URL('/billing?upgrade=connect', request.url));
  }

  // D4 (M-108) — PRÉ-GATE DE UX do limite de contas (evita o round-trip OAuth).
  // O gate REAL fica no callback. Threads é 1 conta por plataforma: se já há
  // conta Threads ativa, é reconexão (sempre permitida). Sem conta prévia + no
  // teto = conta nova → bloqueia aqui.
  const userId = session.user.id;
  const [{ value: activeCount }] = await db
    .select({ value: count() })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)));
  const [existingThreads] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, userId),
        eq(socialAccounts.platform, 'threads'),
        eq(socialAccounts.isActive, true),
      ),
    )
    .limit(1);
  if (!existingThreads && !canAddAccount(toPlan(subscription.plan), activeCount)) {
    return NextResponse.redirect(new URL('/billing?upgrade=accounts', request.url));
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
