import Link from 'next/link';
import {
  ArrowRight,
  CalendarClock,
  Check,
  PlayCircle,
  Send,
  Settings2,
  Share2,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  PLANS,
  PURCHASABLE_PLANS,
  TRIAL_DURATION_DAYS,
  formatPriceBRL,
  type ContentFormat,
  type PurchasablePlan,
} from '@/lib/plans';

// ============================================================
// LANDING PAGE PÚBLICA  (Fase 13 — LAND-01)
// Rota '/' deixou de redirecionar para /dashboard. É a porta de venda.
// Server component estático: nenhum dado dinâmico, nenhuma sessão.
// Suporta dark mode via tokens semânticos (.dark) e é responsiva.
// ============================================================

// Vídeo institucional opcional. Lido em build (env pública); se ausente,
// renderiza um placeholder elegante. NUNCA quebra o build se faltar.
const LANDING_VIDEO_URL = process.env.NEXT_PUBLIC_LANDING_VIDEO_URL;

const REDES = ['Instagram', 'TikTok', 'YouTube', 'Kwai', 'Telegram'];

const FEATURES = [
  {
    icon: Wand2,
    title: 'Geração por IA',
    description:
      'Roteiros, narração, legendas e hashtags criados automaticamente a partir do seu nicho e da sua voz de marca.',
  },
  {
    icon: Send,
    title: 'Publicação automática',
    description:
      'A IA publica sozinha nas suas redes — sem apertar nenhum botão depois da configuração inicial.',
  },
  {
    icon: CalendarClock,
    title: 'Agendamento inteligente',
    description:
      'Calendário de conteúdo montado pela IA, com os melhores horários e cadência consistente toda semana.',
  },
  {
    icon: Share2,
    title: 'Multi-rede',
    description:
      'Conecte Instagram, TikTok, YouTube, Kwai e Telegram e distribua o mesmo conteúdo em todas de uma vez.',
  },
] as const;

const STEPS = [
  {
    icon: Settings2,
    title: 'Configure nicho e voz',
    description:
      'Conte seu nicho, tom de voz e conecte suas redes. Leva poucos minutos — só uma vez.',
  },
  {
    icon: Sparkles,
    title: 'A IA gera e agenda',
    description:
      'A IA cria roteiros, narração, legendas e hashtags e monta seu calendário de publicações.',
  },
  {
    icon: Zap,
    title: 'Publica sozinho',
    description:
      'Tudo é publicado automaticamente, no horário certo, sem você precisar tocar em nada.',
  },
] as const;

const FORMAT_LABELS: Record<ContentFormat, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reels / vídeo',
};

function planTagline(plan: PurchasablePlan): string {
  switch (plan) {
    case 'starter':
      return 'Para começar com consistência.';
    case 'pro':
      return 'Para quem leva conteúdo a sério.';
    case 'agency':
      return 'Para agências e múltiplas marcas.';
  }
}

export default function LandingPage() {
  const year = new Date().getFullYear();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* ===================== HEADER FIXO ===================== */}
      <header className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-heading text-base font-semibold">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="size-4" />
            </span>
            <span>Postador Automático</span>
          </Link>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <ThemeToggle />
            <Button render={<Link href="/login" />} variant="ghost" size="sm">
              Entrar
            </Button>
            <Button render={<Link href="/register" />} size="sm">
              Começar grátis
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* ===================== HERO ===================== */}
        <section className="relative overflow-hidden">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,oklch(0.7_0.05_260/0.18),transparent)]"
          />
          <div className="relative mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <div className="mx-auto max-w-3xl text-center">
              <Badge variant="secondary" className="mb-5">
                <Sparkles className="size-3" />
                Conteúdo no piloto automático
              </Badge>
              <h1 className="font-heading text-4xl font-semibold tracking-tight text-balance sm:text-5xl md:text-6xl">
                Sua marca postando todos os dias.{' '}
                <span className="bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                  Sem você apertar nenhum botão.
                </span>
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-base text-muted-foreground text-pretty sm:text-lg">
                O Postador Automático cria e publica conteúdo personalizado nas suas redes
                sociais. Gera roteiros, narração, legendas e hashtags pelo seu nicho e voz — e
                publica sozinho, no horário certo.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button render={<Link href="/register" />} size="lg" className="w-full sm:w-auto">
                  Começar grátis — {TRIAL_DURATION_DAYS} dias sem cartão
                  <ArrowRight className="size-4" />
                </Button>
                <Button
                  render={<Link href="#planos" />}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto"
                >
                  Ver planos
                </Button>
              </div>
              <p className="mt-4 text-xs text-muted-foreground">
                Publica em {REDES.join(', ')}.
              </p>
            </div>

            {/* Vídeo institucional 16:9 — vídeo se env definida, senão placeholder */}
            <div className="mx-auto mt-14 max-w-4xl">
              <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-foreground/5 ring-1 ring-foreground/10">
                {LANDING_VIDEO_URL ? (
                  <iframe
                    src={LANDING_VIDEO_URL}
                    title="Vídeo institucional — Postador Automático"
                    className="absolute inset-0 size-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-muted to-card">
                    <PlayCircle className="size-16 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-muted-foreground">Vídeo em breve</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ===================== FEATURES ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Tudo que você precisa para crescer no automático
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Da ideia à publicação, sem trabalho manual. A IA cuida do conteúdo enquanto você
              cuida do negócio.
            </p>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((feature) => (
              <Card key={feature.title} className="h-full">
                <CardHeader>
                  <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <feature.icon className="size-5" />
                  </span>
                  <CardTitle className="mt-3 text-lg">{feature.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">{feature.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* ===================== COMO FUNCIONA ===================== */}
        <section className="border-y border-border bg-muted/30">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <div className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="mb-4">
                Como funciona
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
                Em 3 passos. Depois é só deixar rodar.
              </h2>
            </div>
            <div className="mt-12 grid gap-8 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <div key={step.title} className="relative text-center">
                  <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                    <step.icon className="size-6" />
                  </div>
                  <div className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Passo {index + 1}
                  </div>
                  <h3 className="mt-1 font-heading text-lg font-medium">{step.title}</h3>
                  <p className="mx-auto mt-2 max-w-xs text-sm text-muted-foreground">
                    {step.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== PLANOS ===================== */}
        <section id="planos" className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Planos que cabem no seu momento
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Comece com {TRIAL_DURATION_DAYS} dias grátis, sem cartão de crédito. Faça upgrade
              quando quiser.
            </p>
          </div>
          <div className="mt-12 grid items-start gap-6 lg:grid-cols-3">
            {PURCHASABLE_PLANS.map((planKey) => {
              const plan = PLANS[planKey];
              const isPopular = planKey === 'pro';
              return (
                <Card
                  key={planKey}
                  className={
                    isPopular
                      ? 'relative ring-2 ring-primary lg:-translate-y-2'
                      : 'relative'
                  }
                >
                  {isPopular && (
                    <div className="absolute right-4 top-4">
                      <Badge>Mais popular</Badge>
                    </div>
                  )}
                  <CardHeader>
                    <CardTitle className="text-xl">{plan.label}</CardTitle>
                    <CardDescription>{planTagline(planKey)}</CardDescription>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="font-heading text-4xl font-semibold">
                        {formatPriceBRL(plan.priceMonthly)}
                      </span>
                      <span className="text-sm text-muted-foreground">/mês</span>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-5">
                    <ul className="flex flex-col gap-2.5 text-sm">
                      <li className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>
                          Até <strong>{plan.maxAccounts}</strong> contas sociais conectadas
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>
                          Formatos:{' '}
                          {plan.allowedFormats.map((f) => FORMAT_LABELS[f]).join(', ')}
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>
                          {Number.isFinite(plan.regenerationsPerMonth)
                            ? `${plan.regenerationsPerMonth} regenerações por mês`
                            : 'Regenerações ilimitadas'}
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>Geração e publicação automática por IA</span>
                      </li>
                    </ul>
                    <Button
                      render={<Link href="/register" />}
                      variant={isPopular ? 'default' : 'outline'}
                      size="lg"
                      className="w-full"
                    >
                      Começar grátis
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Todos os planos incluem {TRIAL_DURATION_DAYS} dias de teste grátis, sem cartão.
          </p>
        </section>

        {/* ===================== CTA FINAL ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl bg-primary px-6 py-14 text-center text-primary-foreground sm:px-12 sm:py-20">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_50%_at_50%_0%,oklch(1_0_0/0.15),transparent)]"
            />
            <div className="relative mx-auto max-w-2xl">
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Pare de postar manualmente. Comece hoje.
              </h2>
              <p className="mt-4 text-primary-foreground/80 text-pretty">
                Configure uma vez e deixe a IA cuidar do resto. {TRIAL_DURATION_DAYS} dias grátis,
                sem cartão de crédito.
              </p>
              <div className="mt-8">
                <Button
                  render={<Link href="/register" />}
                  variant="secondary"
                  size="lg"
                  className="w-full sm:w-auto"
                >
                  Começar grátis agora
                  <ArrowRight className="size-4" />
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ===================== FOOTER ===================== */}
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sparkles className="size-3" />
            </span>
            <span className="font-medium text-foreground">Postador Automático</span>
          </div>
          <p>&copy; {year} Postador Automático. Todos os direitos reservados.</p>
        </div>
      </footer>
    </div>
  );
}
