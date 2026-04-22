---
phase: 08-autenticacao-e-onboarding
reviewed: 2026-04-19T00:00:00Z
depth: standard
files_reviewed: 14
files_reviewed_list:
  - web/lib/auth.ts
  - web/lib/auth-client.ts
  - web/middleware.ts
  - web/app/api/auth/[...all]/route.ts
  - web/app/(auth)/login/page.tsx
  - web/app/(auth)/register/page.tsx
  - web/app/(dashboard)/layout.tsx
  - web/app/(dashboard)/dashboard/page.tsx
  - web/app/onboarding/actions.ts
  - web/app/onboarding/page.tsx
  - web/app/page.tsx
  - web/db/schema.ts
  - web/components/sign-out-button.tsx
  - web/components/theme-toggle.tsx
findings:
  critical: 3
  warning: 5
  info: 4
  total: 12
status: issues_found
---

# Phase 08: Code Review Report — Autenticação e Onboarding

**Reviewed:** 2026-04-19
**Depth:** standard
**Files Reviewed:** 14
**Status:** issues_found

## Summary

The authentication foundation is solid: Better Auth is integrated correctly, server-side session validation is present in all server components, and the dual-layer protection model (optimistic middleware + authoritative layout guard) is the right pattern. The main risks are an open redirect on login, missing server-action input validation (allowing arbitrary data writes to the DB), and a dual-write race condition in `completeOnboarding` that can leave the user in a permanently broken onboarding loop. All three are fixable before shipping.

---

## Critical Issues

### CR-01: Open Redirect — `redirect` Query Parameter Passed Directly to `callbackURL`

**File:** `web/app/(auth)/login/page.tsx:53` and `:73`

**Issue:** `searchParams.get('redirect')` is taken verbatim from the URL and forwarded as the `callbackURL` for both email sign-in and Google OAuth. An attacker can craft a link like `/login?redirect=https://evil.com` and, after a successful login, Better Auth will redirect the authenticated user to the external domain. This is a classic open-redirect that can be used for phishing.

**Fix:** Validate that the redirect target is a same-origin relative path before using it.

```typescript
// Utility — add to web/lib/safe-redirect.ts
export function safePath(raw: string | null, fallback = '/dashboard'): string {
  if (!raw) return fallback;
  // Accept only paths starting with /  and not //  (protocol-relative)
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  return fallback;
}

// In onSubmit (line 53) and handleGoogle (line 73):
import { safePath } from '@/lib/safe-redirect';

callbackURL: safePath(searchParams.get('redirect'))
```

---

### CR-02: No Input Validation in `completeOnboarding` Server Action

**File:** `web/app/onboarding/actions.ts:17`

**Issue:** The server action accepts `OnboardingData` as a TypeScript interface, but TypeScript types are erased at runtime. The `nicho`, `tom`, and `idioma` strings, and the `frequencia` number, are written directly to the `social_accounts` table without any whitelist or range check. Any client (including a crafted `fetch` request outside the React UI) can write arbitrary strings or out-of-range numbers into the database.

**Fix:** Parse and validate the incoming data with Zod before touching the DB.

```typescript
import { z } from 'zod';

const VALID_NICHOS = [
  'saude_bem_estar','fitness','alimentacao','estetica','moda',
  'empreendedorismo','marketing_digital','finanças','educacao',
  'tecnologia','fotografia','culinaria','pets','viagens','outro',
] as const;

const VALID_TOMS = [
  'profissional','descontraido','motivacional','educativo','divertido','emocional',
] as const;

const VALID_IDIOMAS = ['pt-BR','en','es'] as const;

const onboardingSchema = z.object({
  nicho: z.enum(VALID_NICHOS),
  tom: z.enum(VALID_TOMS),
  idioma: z.enum(VALID_IDIOMAS),
  frequencia: z.number().int().min(1).max(7),
});

export async function completeOnboarding(rawData: unknown) {
  const parsed = onboardingSchema.safeParse(rawData);
  if (!parsed.success) {
    throw new Error('Dados de onboarding inválidos');
  }
  const data = parsed.data;
  // ... rest of the action using `data`
}
```

---

### CR-03: Dual-Write Without Transaction Creates Permanent Onboarding Loop

**File:** `web/app/onboarding/actions.ts:46-57`

**Issue:** The action calls `auth.api.updateUser` (updates the Better Auth session/cookie cache) and then `db.update(users)` (updates the raw DB row) in sequence, with no transaction and no error handling between them. If `auth.api.updateUser` succeeds but the subsequent `db.update` fails (network blip, DB error), the cookie cache reflects `onboardingCompleted: true` for up to 5 minutes (the `cookieCache.maxAge`). Once the cache expires, the server-side read in `DashboardPage` fetches from the DB, finds `false`, and redirects the user back to `/onboarding`. The user is now stuck in a permanent loop and cannot reach the dashboard.

The reverse scenario (DB write succeeds, Better Auth update fails) causes the user to see the onboarding again on next login even though the DB is marked complete.

**Fix:** Remove the `auth.api.updateUser` call entirely. Only update the database directly, and configure Better Auth to always read `onboardingCompleted` from the DB rather than trusting the session payload. If Better Auth must be updated, wrap both operations in a try/catch and roll back or retry consistently. The simplest safe approach:

```typescript
// Single authoritative write — DB only
await db
  .update(users)
  .set({ onboardingCompleted: true })
  .where(eq(users.id, userId));

// Do NOT call auth.api.updateUser separately.
// DashboardPage already re-fetches the session from DB on every request,
// which will reflect the updated value once the cookieCache expires (max 5 min).
// If immediate reflection is required, invalidate the session or reduce cookieCache.maxAge.

redirect('/dashboard');
```

If the 5-minute cookieCache delay is acceptable, remove `auth.api.updateUser` entirely and rely on the DB write alone.

---

## Warnings

### WR-01: Middleware Cookie Check Does Not Validate Session — `onboarding/page.tsx` Has No Server Guard

**File:** `web/middleware.ts:5-13` and `web/app/onboarding/page.tsx`

**Issue:** `getSessionCookie` only checks that a session cookie *exists*; it does not verify the token against the database. A user with a stale, expired, or forged cookie bypasses the middleware and reaches protected routes. For the dashboard this is safe because `DashboardLayout` runs a real DB validation. However, `OnboardingPage` is a pure client component — it has no server-side session guard (no Server Component wrapper, no layout guard for `/onboarding`). An attacker with any cookie value can render the onboarding page and invoke `completeOnboarding` (the server action does validate the session, so data write is protected, but the UI is exposed).

**Fix:** Add a server-side session check either via a Server Component wrapper for the onboarding route, or via a dedicated layout at `web/app/onboarding/layout.tsx`:

```typescript
// web/app/onboarding/layout.tsx
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';

export default async function OnboardingLayout({ children }: { children: React.ReactNode }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect('/login');
  return <>{children}</>;
}
```

---

### WR-02: Silent Failure on Resend Email — User Gets No Feedback

**File:** `web/app/(auth)/register/page.tsx:83-89`

**Issue:** `handleResend` catches all errors silently. If the Resend API is down, rate-limited, or returns an error, the user clicks "Reenviar email" and sees nothing happen — no success toast, no error message. They may resend many times believing it is working, or assume their email was already delivered.

**Fix:** Add minimal user-visible feedback on both success and failure paths:

```typescript
const [resendStatus, setResendStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

const handleResend = async () => {
  setResendStatus('sending');
  try {
    await authClient.sendVerificationEmail({ email: submittedEmail });
    setResendStatus('sent');
  } catch {
    setResendStatus('error');
  }
};
```

Then render a small status message next to the button based on `resendStatus`.

---

### WR-03: Fire-and-Forget Email Send Has No Error Logging

**File:** `web/lib/auth.ts:17`

**Issue:** `void resend.emails.send(...)` intentionally discards the promise. The code comment justifies this as preventing timing attacks (a valid security concern for registration endpoints). However, if the Resend API call fails (invalid API key, network error, bounce), the error is completely silent — no logging, no alerting. Users who register will never receive a verification email and will be stuck at `EMAIL_NOT_VERIFIED` with no recourse except contacting support.

**Fix:** Chain a `.catch` to log the error without re-throwing (preserving the non-blocking behavior):

```typescript
void resend.emails.send({
  from: 'Postador Automático <noreply@postadorautomatico.com>',
  to: user.email,
  subject: 'Verifique seu email',
  html: `<p>Clique <a href="${url}">aqui</a> para ativar sua conta.</p>`,
}).catch((err) => {
  // Log server-side only — do not expose to client
  console.error('[auth] Failed to send verification email to', user.email, err);
});
```

---

### WR-04: Duplicate `getSession` Calls in Dashboard Layout and Page

**File:** `web/app/(dashboard)/layout.tsx:15` and `web/app/(dashboard)/dashboard/page.tsx:6`

**Issue:** Both `DashboardLayout` and `DashboardPage` independently call `auth.api.getSession({ headers: await headers() })`. This results in two database round-trips per dashboard page load. More importantly, the two guards can diverge in future maintenance: if a developer removes the layout guard (thinking the page guard is enough) or vice versa, the protection model silently degrades.

**Fix:** Remove the redundant `getSession` call and redirect from `DashboardPage`. The layout already performs the authoritative check. Pass session data down via props or rely on the layout's guard:

```typescript
// DashboardPage — session already validated by DashboardLayout
// Read onboardingCompleted directly or pass it via props/context
export default async function DashboardPage() {
  // Layout guarantees session is valid; re-fetch only for onboardingCompleted check
  const session = await auth.api.getSession({ headers: await headers() });
  const onboardingCompleted =
    (session!.user as typeof session.user & { onboardingCompleted?: boolean })
      .onboardingCompleted ?? false;

  if (!onboardingCompleted) redirect('/onboarding');
  // ... rest of page
}
```

Or, better, check `onboardingCompleted` inside the layout itself and redirect before rendering children.

---

### WR-05: `RESEND_API_KEY` Non-Null Assertion at Module Load Time

**File:** `web/lib/auth.ts:6`

**Issue:** `new Resend(process.env.RESEND_API_KEY!)` uses the TypeScript non-null assertion operator. If `RESEND_API_KEY` is absent from the environment (CI build, misconfigured deployment, local dev without `.env`), TypeScript does not catch this. The Resend constructor receives `undefined`, which may not throw immediately — the error surfaces later when `resend.emails.send` is actually called, producing a cryptic Resend SDK error rather than a clear startup failure.

**Fix:** Add an explicit startup check:

```typescript
const resendApiKey = process.env.RESEND_API_KEY;
if (!resendApiKey) {
  throw new Error('RESEND_API_KEY environment variable is not set');
}
const resend = new Resend(resendApiKey);
```

This makes misconfiguration fail loudly at startup instead of silently at runtime.

---

## Info

### IN-01: "Esqueceu a senha?" Is a Dead Link

**File:** `web/app/(auth)/login/page.tsx:162`

**Issue:** The forgot-password link uses `href="#"`, which scrolls the page to the top with no navigation or action. It will confuse users who need to recover their account.

**Fix:** Either implement the forgot-password flow using Better Auth's `forgetPassword` API and link to a `/forgot-password` page, or remove the link until the feature is ready.

---

### IN-02: Instagram Connect Step Silently Fakes OAuth

**File:** `web/app/onboarding/page.tsx:109-116`

**Issue:** `handleConnect` runs a `setTimeout` of 800ms and then calls `onSkip()`, making it appear as if connecting to Instagram is in progress. The user sees a loading spinner and then advances to the next step, potentially believing their account was connected. There is no `TODO` comment in the visible UI and no indication that this is a placeholder.

**Fix:** Add a visible placeholder state or rename the button to "Conectar depois (em breve)" to make the unimplemented state clear. At minimum add a `// TODO(phase-09):` comment for tracking.

---

### IN-03: `as any` Cast in Server Action to Update `onboardingCompleted`

**File:** `web/app/onboarding/actions.ts:49`

**Issue:** `body: { onboardingCompleted: true } as any` is used to work around the missing type for the additional field in Better Auth's `updateUser` API. This suppresses TypeScript's type checking at a security-sensitive callsite. If Better Auth changes the API or the field name is misspelled, the failure will be silent at compile time and observable only at runtime.

**Fix:** If keeping the `auth.api.updateUser` call (see CR-03 for the recommendation to remove it), declare a typed augmentation:

```typescript
// Extend the type locally
type UpdateUserBody = Parameters<typeof auth.api.updateUser>[0]['body'] & {
  onboardingCompleted?: boolean;
};
await auth.api.updateUser({
  headers: await headers(),
  body: { onboardingCompleted: true } as UpdateUserBody,
});
```

Or simply remove the `auth.api.updateUser` call as recommended in CR-03.

---

### IN-04: `onValueChange` Props Accept `string | null` but UI Passes `string`

**File:** `web/app/onboarding/page.tsx:162`, `:197`, `:249`

**Issue:** The `onChange` props for `StepNicho`, `StepTom`, and `StepFrequencia` are typed as `(v: string | null) => void` to match the Shadcn `Select.onValueChange` signature. The call sites guard against `null` with `if (v !== null) setState(v)`, which is correct. However, in practice `onValueChange` on Shadcn `Select` never passes `null` — the type signature is overly permissive. This is a minor typing inconsistency, not a bug.

**Fix:** Narrow the prop types to `(v: string) => void` and remove the null guards, or keep the guards as a defensive pattern with a comment explaining the intent.

---

_Reviewed: 2026-04-19_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
