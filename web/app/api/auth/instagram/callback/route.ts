import { NextRequest, NextResponse } from 'next/server';
import { headers, cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { encryptToken } from '@/lib/token-crypto';
import { exchangeCodeForAccount } from '@/lib/instagram-oauth';
import { getOrCreateSubscription } from '@/lib/stripe';
import { canAddAccount, toPlan } from '@/lib/plans';
import { isOnboardingCompleted, oauthReturnPath } from '@/lib/oauth-return';
import {
  clearPendingOnboardingPrefs,
  pendingOnboardingAccountValues,
} from '@/lib/pending-onboarding-prefs';

// Callback do fluxo OAuth do Instagram. Valida sessão + state, troca o code
// pelo token de longa duração, descobre a conta IG business e faz upsert em
// social_accounts (token cifrado em repouso). NUNCA loga o token.

const OAUTH_STATE_COOKIE = 'ig_oauth_state';

function getRedirectUri(): string {
  const override = process.env.INSTAGRAM_REDIRECT_URI;
  if (override) return override;
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/api/auth/instagram/callback`;
}

// W-56 — quem já concluiu o onboarding volta ao /dashboard (não ao wizard).
function redirectTo(request: NextRequest, completed: boolean, ig: string): NextResponse {
  return NextResponse.redirect(
    new URL(oauthReturnPath('instagram', ig, completed), request.url),
  );
}

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  const userId = session.user.id;
  const completed = isOnboardingCompleted(session.user);

  const { searchParams } = new URL(request.url);
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  // Limpa o cookie de state independentemente do resultado.
  cookieStore.delete(OAUTH_STATE_COOKIE);

  // Usuário negou / erro do diálogo da Meta.
  if (searchParams.get('error') || searchParams.get('error_description')) {
    return redirectTo(request, completed, 'denied');
  }

  // Validação CSRF do state.
  const state = searchParams.get('state');
  if (!state || !expectedState || state !== expectedState) {
    return redirectTo(request, completed, 'invalid_state');
  }

  const code = searchParams.get('code');
  if (!code) {
    return redirectTo(request, completed, 'error');
  }

  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) {
    return redirectTo(request, completed, 'error');
  }

  let account;
  try {
    account = await exchangeCodeForAccount(code, {
      appId,
      appSecret,
      redirectUri: getRedirectUri(),
    });
  } catch (err) {
    // Sem conta business -> mensagem específica; demais falhas -> erro genérico.
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('nenhuma conta Instagram business')) {
      return redirectTo(request, completed, 'no_business_account');
    }
    // Não logar o token; só a natureza do erro.
    console.error('[instagram-callback] falha na troca OAuth:', message);
    return redirectTo(request, completed, 'error');
  }

  const tokenExpiresAt = new Date(Date.now() + account.expiresInSec * 1000);
  const encryptedToken = encryptToken(account.accessToken);

  // Upsert por (userId + platformAccountId).
  const [existing] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, userId),
        eq(socialAccounts.platformAccountId, account.platformAccountId),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .update(socialAccounts)
      .set({
        accessToken: encryptedToken,
        tokenExpiresAt,
        platformUsername: account.username ?? null,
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
      platform: 'instagram',
      platformAccountId: account.platformAccountId,
      platformUsername: account.username ?? null,
      accessToken: encryptedToken,
      tokenExpiresAt,
      isActive: true,
      ...prefs.values,
    });
    if (prefs.pending) await clearPendingOnboardingPrefs(userId);
  }

  return redirectTo(request, completed, 'connected');
}
