import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Toaster } from 'sonner';
import { auth } from '@/lib/auth';
import { isOnboardingCompleted } from '@/lib/oauth-return';

export default async function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect('/login');
  // W-56 — quem já concluiu não refaz o wizard (os callbacks OAuth também já
  // devolvem esses usuários ao /dashboard em vez do /onboarding).
  if (isOnboardingCompleted(session.user)) redirect('/dashboard');
  return (
    <>
      {children}
      {/* W-56 — o wizard mostra falhas do submit em toast. */}
      <Toaster richColors position="top-right" />
    </>
  );
}
