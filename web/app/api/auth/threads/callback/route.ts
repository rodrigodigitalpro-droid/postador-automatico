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

// Callback do OAuth do THREADS (v4.2 — M-26): valida state (CSRF), troca o
// code por token curto → token de LONGA duração (60 dias, renovável), busca
// o perfil e grava a conexão (token cifrado). NUNCA loga tokens.

const OAUTH_STATE_COOKIE = 'th_oauth_state';
const THREADS_GRAPH = 'https://graph.threads.net';

// W-56 — durante o onboarding volta ao wizard; depois dele, ao /settings.
function redirectTo(request: NextRequest, completed: boolean, status: string): NextResponse {
  return NextResponse.redirect(
    new URL(oauthReturnPath('threads', status, completed), request.url),
  );
}

function getRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/threads/callback`;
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

  // CSRF: state precisa bater com o cookie httpOnly (e o cookie é consumido).
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  cookieStore.delete(OAUTH_STATE_COOKIE);
  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectTo(request, completed, 'error');
  }

  const appId = process.env.THREADS_APP_ID;
  const appSecret = process.env.THREADS_APP_SECRET;
  if (!appId || !appSecret) {
    return redirectTo(request, completed, 'config');
  }

  try {
    // 1) code → token curto
    const shortRes = await fetch(`${THREADS_GRAPH}/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        grant_type: 'authorization_code',
        redirect_uri: getRedirectUri(),
        code,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const shortData = (await shortRes.json()) as {
      access_token?: string;
      user_id?: number | string;
      error_message?: string;
    };
    if (!shortRes.ok || !shortData.access_token) {
      console.error(
        '[threads-callback] troca de code falhou:',
        shortData.error_message ?? shortRes.status,
      );
      return redirectTo(request, completed, 'error');
    }

    // 2) curto → LONGA duração (~60 dias)
    // AUD-F8 (bônus) — mantido em GET DE PROPÓSITO: este é o endpoint
    // /access_token (grant_type=th_exchange_token), que a Threads Graph API
    // define como GET-only — diferente do /oauth/access_token (troca do code,
    // passo 1 acima), que aceita POST form-encoded e já usamos assim. Não há
    // variante POST deste endpoint pra espelhar; trocar o método quebraria a
    // conexão. O token trafega sobre TLS (query cifrada em trânsito); o risco
    // residual é log server-side da Meta, fora do nosso controle.
    const longRes = await fetch(
      `${THREADS_GRAPH}/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(appSecret)}&access_token=${encodeURIComponent(shortData.access_token)}`,
      { signal: AbortSignal.timeout(20_000) },
    );
    const longData = (await longRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    const accessToken = longData.access_token ?? shortData.access_token;
    const expiresInSec = longData.expires_in ?? 60 * 24 * 60 * 60;

    // 3) perfil (id + username)
    const meRes = await fetch(
      `${THREADS_GRAPH}/v1.0/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(20_000) },
    );
    const me = (await meRes.json()) as { id?: string; username?: string };
    if (!meRes.ok || !me.id) {
      return redirectTo(request, completed, 'error');
    }

    const encrypted = encryptToken(accessToken);
    const tokenExpiresAt = new Date(Date.now() + expiresInSec * 1000);

    // Upsert por (userId + platform='threads').
    const [existing] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, 'threads'),
        ),
      )
      .limit(1);

    if (existing) {
      await db
        .update(socialAccounts)
        .set({
          platformAccountId: me.id,
          platformUsername: me.username ?? null,
          accessToken: encrypted,
          tokenExpiresAt,
          isActive: true,
        })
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
        platform: 'threads',
        platformAccountId: me.id,
        platformUsername: me.username ?? null,
        accessToken: encrypted,
        tokenExpiresAt,
        isActive: true,
        ...prefs.values,
      });
      if (prefs.pending) await clearPendingOnboardingPrefs(userId);
    }

    return redirectTo(request, completed, 'connected');
  } catch (err) {
    console.error(
      '[threads-callback] erro inesperado:',
      err instanceof Error ? err.message : String(err),
    );
    return redirectTo(request, completed, 'error');
  }
}
