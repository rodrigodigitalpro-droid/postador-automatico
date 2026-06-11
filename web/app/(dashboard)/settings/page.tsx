import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { SettingsForm } from '@/components/settings-form';
import { ConnectionsCard } from '@/components/connections-card';
import { Alert, AlertDescription } from '@/components/ui/alert';

export const metadata = {
  title: 'Configurações — Postador Automático',
};

// ============================================================
// W-01/W-03 — /settings: editar perfil de conteúdo pós-onboarding
// e zona de perigo (exclusão de conta, LGPD).
// ============================================================

export default async function SettingsPage() {
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  if (!session?.user) {
    redirect('/login');
  }

  const accounts = await db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.userId, session.user.id));

  const primary =
    accounts.find((a) => a.isActive && a.platform === 'instagram') ??
    accounts.find((a) => a.platform === 'instagram') ??
    null;

  // v4.2 — mapa plataforma → username das conexões ATIVAS.
  const connections: Record<string, string | null> = {};
  for (const a of accounts) {
    if (a.isActive) connections[a.platform] = a.platformUsername;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Configurações</h1>
        <p className="text-sm text-muted-foreground">
          Ajuste como a IA cria conteúdo para a sua marca.
        </p>
      </div>

      {/* v4.2 — conexões multiplataforma */}
      <ConnectionsCard connections={connections} />

      {primary ? (
        <SettingsForm
          socialAccountId={primary.id}
          username={primary.platformUsername}
          initial={{
            nicho: primary.nicho ?? '',
            tom: primary.tom ?? 'casual',
            idioma: primary.idioma ?? 'pt-BR',
            frequencia: primary.frequencia ?? 3,
          }}
        />
      ) : (
        <Alert>
          <AlertDescription>
            Conecte uma conta do Instagram no dashboard para configurar o
            perfil de conteúdo.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
