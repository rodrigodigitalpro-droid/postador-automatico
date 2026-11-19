import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { CheckCircle2, Timer } from 'lucide-react';
import { auth } from '@/lib/auth';
import { getOrCreateSubscription } from '@/lib/stripe';
import { hasActiveAccess } from '@/lib/access';
import { PLANS, toPlan } from '@/lib/plans';
import { PageHeader } from '@/components/page-header';
import { ProfileForm } from '@/components/profile-form';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const metadata = {
  title: 'Perfil', // W-54 — sufixo vem do title.template do layout
};

const STATUS_LABELS: Record<string, string> = {
  trialing: 'Em período de teste',
  active: 'Ativo',
  canceled: 'Cancelado',
  past_due: 'Pagamento pendente',
};

// ============================================================
// W-42 — /perfil: nome + foto editáveis; e-mail e plano só-leitura.
// Server component: lê a sessão (autoritativa) + a subscription do usuário.
// ============================================================

export default async function PerfilPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    redirect('/login');
  }

  const subscription = await getOrCreateSubscription(session.user.id);
  const plan = toPlan(subscription.plan);
  const active = hasActiveAccess(subscription);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sua Conta"
        title="Perfil"
        description="Atualize seu nome e foto. E-mail e plano são apenas para leitura."
      />

      <ProfileForm
        initialName={session.user.name ?? ''}
        initialImage={session.user.image ?? null}
        email={session.user.email}
      />

      {/* Card só-leitura: plano + status + datas (reusa labels de plans.ts) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Plano e assinatura</CardTitle>
          <CardDescription>
            Para trocar de plano, gerenciar ou cancelar, acesse a página de Planos.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{PLANS[plan].label}</Badge>
            <Badge variant={active ? 'default' : 'outline'}>
              {active ? (
                <CheckCircle2 className="size-3" />
              ) : (
                <Timer className="size-3 opacity-60" />
              )}
              {STATUS_LABELS[subscription.status] ?? subscription.status}
            </Badge>
          </div>

          {subscription.status === 'trialing' && subscription.trialEndsAt && (
            <p className="text-muted-foreground">
              Fim do período de teste:{' '}
              <span className="text-foreground">
                {subscription.trialEndsAt.toLocaleDateString('pt-BR')}
              </span>
            </p>
          )}

          {subscription.status === 'active' && subscription.currentPeriodEnd && (
            <p className="text-muted-foreground">
              Próxima cobrança:{' '}
              <span className="text-foreground">
                {subscription.currentPeriodEnd.toLocaleDateString('pt-BR')}
              </span>
            </p>
          )}

          {!active && (
            <p className="text-muted-foreground">
              Sem plano ativo no momento — assine em Planos para reativar a
              geração e a publicação automática.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
