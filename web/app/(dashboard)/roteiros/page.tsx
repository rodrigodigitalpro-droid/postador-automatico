import { redirect } from 'next/navigation';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { getSessionCached, getSubscriptionCached } from '@/lib/session';
import { db } from '@/lib/db';
import { socialAccounts, videoScripts } from '@/db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { PageHeader } from '@/components/page-header';
import { ConnectInstagramButton } from '@/components/connect-instagram-button';
import { CreditBudgetCard } from '@/components/credit-budget-card';
import { GenerateScriptButton } from '@/components/generate-script-button';
import { AutoRefresh } from '@/components/auto-refresh';
import { ScriptList, type ScriptItem } from '@/components/script-list';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { hasActiveAccess } from '@/lib/access';
// M-108 #A4 — getCreditAccounting saiu do actions.ts ('use server' virava
// endpoint aberto por userId) para @/lib/credit-accounting (módulo normal).
import { getCreditAccounting } from '@/lib/credit-accounting';

// M-53 — página "Roteiros": Roteirista credit-aware. Lista os roteiros gerados,
// mostra os créditos restantes do mês e permite gerar um roteiro novo / ajustar
// o teto mensal de créditos.

/** Converte uma linha de video_scripts no shape esperado pela lista. */
function toScriptItem(row: typeof videoScripts.$inferSelect): ScriptItem {
  let parsed: { scenes?: unknown; tools?: unknown } = {};
  try {
    parsed = JSON.parse(row.payload) as typeof parsed;
  } catch {
    parsed = {};
  }
  const scenes = Array.isArray(parsed.scenes)
    ? (parsed.scenes as ScriptItem['scenes'])
    : [];
  const tools = Array.isArray(parsed.tools)
    ? (parsed.tools as ScriptItem['tools'])
    : [];
  return {
    id: row.id,
    topic: row.topic,
    format: row.format,
    sceneCount: row.sceneCount,
    sceneDurationS: row.sceneDurationS,
    creditsEstimated: row.creditsEstimated,
    used: row.used,
    createdAt: row.createdAt.toISOString(),
    scenes,
    tools,
  };
}

export default async function RoteirosPage() {
  const session = (await getSessionCached())!;
  const userId = session.user.id;

  const subscription = await getSubscriptionCached(userId);
  const entitled = hasActiveAccess(subscription);

  const [account] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.isActive, true)))
    .limit(1);

  const scriptRows = await db
    .select()
    .from(videoScripts)
    .where(eq(videoScripts.userId, userId))
    .orderBy(desc(videoScripts.createdAt));
  const scripts = scriptRows.map(toScriptItem);

  const accounting = account
    ? await getCreditAccounting(userId, account)
    : null;

  return (
    <div className="space-y-6">
      {/* G6-roteiros-refresh — repõe a lista sozinha quando a task da nuvem
          termina o roteiro novo (mesmo padrão do dashboard), sem F5.
          W-60 — a geração não deixa marcador no banco: o GenerateScriptButton
          acelera o polling via markAutoRefreshInFlight(). */}
      <AutoRefresh inFlight={false} />

      <PageHeader
        eyebrow="Creator Studio"
        title="Roteiros"
        description="Roteiros de vídeo (avatar) dimensionados pelos seus créditos do Google Flow do mês"
      >
        {account && entitled && <GenerateScriptButton />}
      </PageHeader>

      {!entitled && (
        <Alert className="border-brand/40 bg-brand/[0.06] [&>svg]:text-brand">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              Seu período de teste terminou (ou não há plano ativo). A geração de
              roteiros está <strong>pausada</strong>.
            </span>
            <Link
              href="/billing"
              className="font-semibold text-brand underline underline-offset-2"
            >
              Assinar para reativar
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {!account && (
        <div className="flex justify-center">
          <ConnectInstagramButton />
        </div>
      )}

      {account && accounting && (
        <CreditBudgetCard
          socialAccountId={account.id}
          monthlyBudget={accounting.monthlyBudget}
          spent={accounting.spent}
          remaining={accounting.remaining}
          generatedThisMonth={accounting.generatedThisMonth}
          usedThisMonth={accounting.usedThisMonth}
          videosPerMonth={accounting.videosPerMonth}
        />
      )}

      <ScriptList scripts={scripts} />
    </div>
  );
}
