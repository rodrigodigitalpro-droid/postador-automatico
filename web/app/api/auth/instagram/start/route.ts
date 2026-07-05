import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { getUserAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { canAddAccount, toPlan } from '@/lib/plans';

// Inicia o fluxo OAuth do Instagram (Facebook Login — contas Business/Creator).
// Exige sessão; gera um `state` CSRF em cookie httpOnly e redireciona ao
// diálogo OAuth da Meta.

const OAUTH_STATE_COOKIE = 'ig_oauth_state';
const FB_DIALOG_BASE = 'https://www.facebook.com/v21.0/dialog/oauth';
const SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  // M-67 — sem este escopo a Graph API recusa /insights com "(#10) Application
  // does not have permission" → reach/saves/shares ficam null e o ESTRATEGISTA
  // (M-40) opera cego ao alcance. Likes/comentários vêm dos campos da mídia (não
  // exigem este escopo), por isso só o ALCANCE zerava. Exige reconexão da conta
  // pra o token novo carregar a permissão (token antigo não tem).
  'instagram_manage_insights',
  'pages_show_list',
  'pages_read_engagement',
  'business_management',
].join(',');

function getRedirectUri(): string {
  // Override opcional; caso contrário deriva de NEXT_PUBLIC_APP_URL.
  const override = process.env.INSTAGRAM_REDIRECT_URI;
  if (override) return override;
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/instagram/callback`;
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
  // O gate REAL fica no callback (distingue reconexão de conta nova). Aqui só
  // bloqueamos quando o teto já estourou E não há conta IG ativa para reconectar
  // (reconexão é sempre permitida). Sem conta IG prévia + no teto = nova conta.
  const userId = session.user.id;
  const [{ value: activeCount }] = await db
    .select({ value: count() })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)));
  const [existingIg] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, userId),
        eq(socialAccounts.platform, 'instagram'),
        eq(socialAccounts.isActive, true),
      ),
    )
    .limit(1);
  if (!existingIg && !canAddAccount(toPlan(subscription.plan), activeCount)) {
    return NextResponse.redirect(new URL('/billing?upgrade=accounts', request.url));
  }

  const appId = process.env.META_APP_ID;
  if (!appId) {
    return NextResponse.redirect(new URL('/onboarding?ig=error', request.url));
  }

  // CSRF: state aleatório, gravado em cookie httpOnly e ecoado pela Meta.
  const state = randomBytes(32).toString('hex');
  const cookieStore = await cookies();
  cookieStore.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 10, // 10 minutos
  });

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getRedirectUri(),
    state,
    response_type: 'code',
    scope: SCOPES,
  });

  return NextResponse.redirect(`${FB_DIALOG_BASE}?${params.toString()}`);
}
