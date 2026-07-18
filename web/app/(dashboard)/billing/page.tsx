import { headers } from 'next/headers';
import { Check, X, Timer } from 'lucide-react';
import { auth } from '@/lib/auth';
import { getOrCreateSubscription } from '@/lib/stripe';
import {
  PLANS,
  PURCHASABLE_PLANS,
  type ContentFormat,
  canUseFormat,
  formatPriceBRL,
  regenerationLimit,
  toPlan,
} from '@/lib/plans';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { SubscribeButton } from '@/components/subscribe-button';
import { ManageSubscriptionButton } from '@/components/manage-subscription-button';

const FORMAT_LABELS: Record<ContentFormat, string> = {
  image: 'Imagens',
  carousel: 'Carrosséis',
  reel: 'Reels',
};

const ALL_FORMATS: ContentFormat[] = ['image', 'carousel', 'reel'];

const STATUS_LABELS: Record<string, string> = {
  trialing: 'Em período de teste',
  active: 'Ativo',
  canceled: 'Cancelado',
  past_due: 'Pagamento pendente',
};

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{
    success?: string;
    canceled?: string;
    upgrade?: string;
    suspenso?: string;
  }>;
}) {
  const params = await searchParams;
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  const subscription = await getOrCreateSubscription(userId);
  const currentPlan = toPlan(subscription.plan);

  // W-07 — urgência de conversão: trial terminando em <= 3 dias.
  const trialDaysLeft =
    subscription.status === 'trialing' && subscription.trialEndsAt
      ? Math.max(
          0,
          Math.ceil(
            (subscription.trialEndsAt.getTime() - Date.now()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;
  const trialEndingSoon = trialDaysLeft !== null && trialDaysLeft <= 3;

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Sua Conta</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Planos e Assinatura</h1>
        <p className="text-sm text-muted-foreground">
          Escolha o plano ideal para o seu volume de contas e formatos de conteúdo.
        </p>
      </div>

      {/* M-148 — o gate de suspensão do layout trouxe o usuário pra cá:
          conta sem plano ativo/trial vencido fica SUSPENSA (painel bloqueado)
          até reativar. Mensagem honesta e acionável. */}
      {params.suspenso && !params.success && (
        <Alert variant="destructive">
          <AlertDescription>
            Sua conta está suspensa: o período de teste terminou ou o pagamento
            não foi confirmado. A publicação automática está pausada e os seus
            posts ficam preservados — assine um plano abaixo para reativar tudo
            de onde parou.
          </AlertDescription>
        </Alert>
      )}
      {params.success && (
        <Alert>
          <AlertDescription>
            Pagamento confirmado! Sua assinatura será ativada em instantes.
          </AlertDescription>
        </Alert>
      )}
      {params.canceled && (
        <Alert variant="destructive">
          <AlertDescription>Checkout cancelado. Nenhuma cobrança foi feita.</AlertDescription>
        </Alert>
      )}
      {/* W-26 — chegou aqui pelo gate de paywall (tentou conectar conta sem plano). */}
      {params.upgrade === 'connect' && (
        <Alert className="border-brand/40 bg-brand/[0.06]">
          <AlertDescription>
            Assine um plano para conectar suas contas e ativar a publicação automática.
          </AlertDescription>
        </Alert>
      )}
      {/* D4 (M-108) — atingiu o limite de contas do plano ao tentar conectar mais uma. */}
      {params.upgrade === 'accounts' && (
        <Alert className="border-brand/40 bg-brand/[0.06]">
          <AlertDescription>
            Você atingiu o limite de contas conectadas do seu plano. Faça upgrade para conectar mais contas.
          </AlertDescription>
        </Alert>
      )}

      {/* W-07 — lembrete de fim de trial com urgência */}
      {trialEndingSoon && (
        <Alert className="border-amber-500/60 bg-amber-500/10 [&>svg]:text-amber-600">
          <Timer className="h-4 w-4" />
          <AlertDescription className="font-medium">
            {trialDaysLeft === 0
              ? 'Seu período de teste termina HOJE — assine agora para o autopilot continuar publicando sem pausa.'
              : `Seu período de teste termina em ${trialDaysLeft} dia${trialDaysLeft === 1 ? '' : 's'} — assine abaixo para não interromper as publicações automáticas.`}
          </AlertDescription>
        </Alert>
      )}

      {/* BILL-03 — estado atual do plano do usuário */}
      <Card>
        <CardHeader>
          <CardTitle>Seu plano atual</CardTitle>
          <CardDescription>
            {PLANS[currentPlan].label} — {STATUS_LABELS[subscription.status] ?? subscription.status}
            {currentPlan === 'trial' && subscription.trialEndsAt && (
              <> · trial até {subscription.trialEndsAt.toLocaleDateString('pt-BR')}</>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex flex-wrap gap-2">
            {ALL_FORMATS.map((format) => {
              const allowed = canUseFormat(currentPlan, format);
              return (
                <Badge key={format} variant={allowed ? 'default' : 'outline'}>
                  {allowed ? (
                    <Check className="size-3" />
                  ) : (
                    <X className="size-3 opacity-50" />
                  )}
                  {FORMAT_LABELS[format]}
                </Badge>
              );
            })}
          </div>
          {/* M-109 #escada-de-formatos — no trial todos os formatos ficam
              liberados (badges todas marcadas); explica que a escada por plano
              passa a valer depois de assinar, pra a expectativa bater. */}
          {currentPlan === 'trial' && (
            <p className="text-xs text-muted-foreground">
              Durante o teste você experimenta todos os formatos. Ao assinar, cada plano libera os
              formatos da sua faixa — Reels são exclusivos do Agency.
            </p>
          )}
        </CardContent>
        {/* BILL-04 — autogerenciar/cancelar (só quem já assinou tem customer). */}
        {subscription.stripeCustomerId && (
          <CardFooter>
            <ManageSubscriptionButton />
          </CardFooter>
        )}
      </Card>

      {/* BILL-02 — os 3 planos compráveis */}
      <div className="grid gap-4 md:grid-cols-3">
        {PURCHASABLE_PLANS.map((plan) => {
          const config = PLANS[plan];
          const limit = regenerationLimit(plan);
          return (
            <Card key={plan} className="flex flex-col">
              <CardHeader>
                <CardTitle>{config.label}</CardTitle>
                <CardDescription>
                  <span className="text-2xl font-bold text-foreground">
                    {formatPriceBRL(config.priceMonthly)}
                  </span>
                  <span className="text-muted-foreground">/mês</span>
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 space-y-2 text-sm">
                <p>
                  {config.maxAccounts} {config.maxAccounts === 1 ? 'conta' : 'contas'} conectadas
                </p>
                <p>
                  {Number.isFinite(limit) ? `${limit} regenerações/mês` : 'Regenerações ilimitadas'}
                </p>
                <ul className="space-y-1">
                  {ALL_FORMATS.map((format) => (
                    <li key={format} className="flex items-center gap-2">
                      {config.allowedFormats.includes(format) ? (
                        <Check className="size-4 text-foreground" />
                      ) : (
                        <X className="size-4 text-muted-foreground" />
                      )}
                      <span
                        className={
                          config.allowedFormats.includes(format)
                            ? ''
                            : 'text-muted-foreground line-through'
                        }
                      >
                        {FORMAT_LABELS[format]}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter>
                <SubscribeButton
                  plan={plan}
                  label="Assinar"
                  current={currentPlan === plan && subscription.status === 'active'}
                />
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
