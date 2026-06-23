import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { SettingsForm } from '@/components/settings-form';
import { ConnectionsCard } from '@/components/connections-card';
import { AutopilotScheduleCard } from '@/components/autopilot-schedule-card';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Parse seguro de coluna JSON-array (string[]/number[]) com fallback. */
function parseJsonArray<T>(raw: string | null, fallback: T[]): T[] {
  if (!raw) return fallback;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : fallback;
  } catch {
    return fallback;
  }
}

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
      <PageHeader
        eyebrow="Sua Máquina"
        title="Configurações"
        description="Ajuste como a IA cria conteúdo para a sua marca."
      />

      {/* v4.2 — conexões multiplataforma */}
      <ConnectionsCard connections={connections} />

      {/* v4.3 — agenda do piloto automático */}
      {primary && (
        <AutopilotScheduleCard
          socialAccountId={primary.id}
          initial={{
            scheduleDays: parseJsonArray<number>(primary.scheduleDays, []),
            scheduleTimes: parseJsonArray<string>(primary.scheduleTimes, []),
            postsPerDay: primary.postsPerDay ?? 1,
            defaultPlatforms: parseJsonArray<string>(primary.defaultPlatforms, [
              'instagram',
            ]),
            threadsTextIntervalHours: primary.threadsTextIntervalHours ?? 0,
          }}
          connectedPlatforms={Object.keys(connections)}
        />
      )}

      {primary ? (
        <SettingsForm
          socialAccountId={primary.id}
          username={primary.platformUsername}
          initial={{
            nicho: primary.nicho ?? '',
            tom: primary.tom ?? 'casual',
            idioma: primary.idioma ?? 'pt-BR',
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
