import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { encryptToken } from '@/lib/token-crypto';
import { getOrCreateSubscription } from '@/lib/stripe';
import { canAddAccount, toPlan } from '@/lib/plans';
import { isOnboardingCompleted, oauthReturnPath } from '@/lib/oauth-return';
import {
  clearPendingOnboardingPrefs,
  pendingOnboardingAccountValues,
} from '@/lib/pending-onboarding-prefs';

// Callback do OAuth do YOUTUBE (v4.2 — M-27): valida state, troca o code por
// access+REFRESH token, identifica o canal e grava a conexão. O refresh
// token (cifrado) é o que o motor usa para publicar Shorts. NUNCA loga tokens.

const OAUTH_STATE_COOKIE = 'yt_oauth_state';

// W-56 — durante o onboarding volta ao wizard; depois dele, ao /settings.
function redirectTo(request: NextRequest, completed: boolean, status: string): NextResponse {
  return NextResponse.redirect(
    new URL(oauthReturnPath('youtube', status, completed), request.url),
  );
}

function getRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/youtube/callback`;
}

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  const userId = session.user.id;
  const completed = isOnboardingCompleted(session.user);

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  cookieStore.delete(OAUTH_STATE_COOKIE);
  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectTo(request, completed, 'error');
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return redirectTo(request, completed, 'config');
  }

  try {
    // 1) code → access + refresh token
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        redirect_uri: getRedirectUri(),
        code,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      error?: string;
    };
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error(
        '[youtube-callback] troca de code falhou:',
        tokenData.error ?? tokenRes.status,
      );
      return redirectTo(request, completed, 'error');
    }
    if (!tokenData.refresh_token) {
      // Sem refresh token o motor não consegue publicar de forma duradoura.
      return redirectTo(request, completed, 'no_refresh');
    }

    // 2) identificar o canal
    const chRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(20_000),
      },
    );
    const chData = (await chRes.json()) as {
      items?: Array<{ id?: string; snippet?: { title?: string } }>;
    };
    const channel = chData.items?.[0];
    if (!chRes.ok || !channel?.id) {
      return redirectTo(request, completed, 'no_channel');
    }

    // 3) upsert por (userId + platform='youtube')
    const [existing] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, 'youtube'),
        ),
      )
      .limit(1);

    const values = {
      platformAccountId: channel.id,
      platformUsername: channel.snippet?.title ?? null,
      accessToken: encryptToken(tokenData.access_token),
      refreshToken: encryptToken(tokenData.refresh_token),
      tokenExpiresAt: null as Date | null, // refresh token não expira por tempo
      isActive: true,
    };

    if (existing) {
      await db
        .update(socialAccounts)
        .set(values)
        .where(eq(socialAccounts.id, existing.id));
    } else {
      // D4 (M-108) — LIMITE DE CONTAS POR PLANO. Só no INSERT (conta nova); a
      // reconexão acima é sempre permitida. Conta as contas ATIVAS e bloqueia
      // antes de inserir se o plano já estourou o teto (canAddAccount era código
      // morto até aqui). Redireciona ao billing sem gravar a conexão.
      const subscription = await getOrCreateSubscription(userId);
      const [{ value: activeCount }] = await db
        .select({ value: count() })
        .from(socialAccounts)
        .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)));
      if (!canAddAccount(toPlan(subscription.plan), activeCount)) {
        return NextResponse.redirect(new URL('/billing?upgrade=accounts', request.url));
      }

      // W-64 — prefs do onboarding gravadas sem conta (user.onboarding_prefs)
      // entram no INSERT da conta nova; a coluna é limpa logo depois.
      const prefs = await pendingOnboardingAccountValues(userId);
      await db.insert(socialAccounts).values({
        id: randomUUID(),
        userId,
        platform: 'youtube',
        ...values,
        ...prefs.values,
      });
      if (prefs.pending) await clearPendingOnboardingPrefs(userId);
    }

    return redirectTo(request, completed, 'connected');
  } catch (err) {
    console.error(
      '[youtube-callback] erro inesperado:',
      err instanceof Error ? err.message : String(err),
    );
    return redirectTo(request, completed, 'error');
  }
}
