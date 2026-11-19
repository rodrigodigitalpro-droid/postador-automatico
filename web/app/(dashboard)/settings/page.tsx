import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { socialAccounts } from '@/db/schema';
import { SettingsForm } from '@/components/settings-form';
import { publicLinkPageUrl } from '@/lib/link-page-format';
import { ConnectionsCard } from '@/components/connections-card';
import { AutopilotModeCard } from '@/components/autopilot-mode-card';
import { AutopilotScheduleCard } from '@/components/autopilot-schedule-card';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  withDerivedPlatforms,
  zernioPlatformsForUser,
} from '@/lib/platforms';
import { resolveLinkedFacebookPageName } from '@/lib/facebook-page-status';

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
  title: 'Configurações', // W-54 — sufixo vem do title.template do layout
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

  // M-175c — status REAL da Página do Facebook (Graph API com o token do
  // IG): Página vinculada com permissão de post → "Conectado · nome".
  // Falha/token sem escopo → null (card mostra o CTA de reconexão).
  const facebookPageName =
    primary?.isActive && primary.accessToken
      ? await resolveLinkedFacebookPageName(
          primary.accessToken,
          primary.platformAccountId,
        )
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sua Máquina"
        title="Configurações"
        description="Ajuste como a IA cria conteúdo para a sua marca."
      />

      {/* v4.2 — conexões multiplataforma. M-143: redes via Zernio (TikTok)
          aparecem como conectadas pro dono — antes mostrava "aguardando
          auditoria" mesmo com a publicação ativa, confundindo. */}
      <ConnectionsCard
        connections={connections}
        zernioPlatforms={zernioPlatformsForUser(session.user.id)}
        facebookPageName={facebookPageName}
      />

      {/* F5 (M-108) — modo de publicação ACIMA da agenda: a agenda promete
          "gera e publica sozinha", mas isso só vale conforme o modo (default =
          aprovação manual). Mostrar o modo aqui alinha a promessa à realidade. */}
      {primary && (
        <AutopilotModeCard
          socialAccountId={primary.id}
          initialMode={primary.autoPublishMode}
        />
      )}

      {/* v4.3 — agenda do piloto automático */}
      {primary && (
        <AutopilotScheduleCard
          socialAccountId={primary.id}
          // F6 (M-108) — passa o nicho pra mostrar os picos REAIS do nicho no modo picos.
          niche={primary.nicho}
          initial={{
            scheduleDays: parseJsonArray<number>(primary.scheduleDays, []),
            scheduleTimes: parseJsonArray<string>(primary.scheduleTimes, []),
            postsPerDay: primary.postsPerDay ?? 1,
            defaultPlatforms: parseJsonArray<string>(primary.defaultPlatforms, [
              'instagram',
            ]),
            threadsTextIntervalHours: primary.threadsTextIntervalHours ?? 0,
          }}
          connectedPlatforms={[
            ...new Set([
              // M-199e — withDerivedPlatforms cobre TODAS as redes que
              // derivam do Instagram (Página do FB e Story). Antes era um
              // `? ['facebook'] : []` literal e o Story ficava com o checkbox
              // DESABILITADO: aparecia na lista e não deixava marcar.
              ...withDerivedPlatforms(Object.keys(connections)),
              // M-143 — redes via Zernio (TikTok/LinkedIn) contam como
              // conectadas no seletor de redes-padrão, só pro dono do Zernio.
              ...zernioPlatformsForUser(session.user.id),
            ]),
          ]}
        />
      )}

      {primary ? (
        <SettingsForm
          socialAccountId={primary.id}
          username={primary.platformUsername}
          // M-114 #controle-de-marca — URL pública da página de links
          // (/links/{handle}) montada no server; null quando não há @ salvo.
          linkPageUrl={publicLinkPageUrl(
            primary.platformUsername,
            process.env.NEXT_PUBLIC_APP_URL,
          )}
          // M-117c — a conexão é POSTERIOR aos escopos de mensagens (08/07/26)?
          // Heurística sem migration: o token IG dura 60 dias, então
          // tokenExpiresAt >= 06/09/26 = reconectado em/após 08/07 (quando o
          // start passou a pedir instagram_manage_messages). Esconde o aviso
          // amarelo "reconecte o Instagram" — queixa real do fundador: ele
          // reconectava e o aviso fixo continuava lá.
          dmScopesGranted={Boolean(
            primary.tokenExpiresAt &&
              primary.tokenExpiresAt.getTime() >=
                new Date('2026-09-06T00:00:00Z').getTime(),
          )}
          initial={{
            nicho: primary.nicho ?? '',
            tom: primary.tom ?? 'casual',
            idioma: primary.idioma ?? 'pt-BR',
            // M-109 #controle-de-marca — defaults = comportamento atual (ligados;
            // voz no padrão do sistema). reelVoice null → '' (padrão do sistema).
            trendjackingEnabled: primary.trendjackingEnabled ?? true,
            followSlideEnabled: primary.followSlideEnabled ?? true,
            reelVoice: primary.reelVoice ?? '',
            // M-119c #radar-no-piloto — reels do radar no piloto (default true
            // no schema: radar restrito ao fundador, coluna inerte sem candidato).
            radarAutopilotEnabled: primary.radarAutopilotEnabled ?? true,
            // M-114 #comment-to-DM — opt-in do funil (default false no schema).
            commentDmEnabled: primary.commentDmEnabled ?? false,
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
