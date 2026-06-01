import Link from 'next/link';
import {
  ArrowRight,
  CalendarClock,
  Check,
  Clock3,
  Frown,
  Mic,
  Repeat2,
  Send,
  Settings2,
  Share2,
  Sparkles,
  Smile,
  Wand2,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Reveal } from '@/components/landing/reveal';
import { SiteHeader } from '@/components/landing/site-header';
import { ProductMock } from '@/components/landing/product-mock';
import {
  PLANS,
  PURCHASABLE_PLANS,
  TRIAL_DURATION_DAYS,
  formatPriceBRL,
  type ContentFormat,
  type PurchasablePlan,
} from '@/lib/plans';

// ============================================================
// LANDING PAGE PÚBLICA — redesign premium "Studio Noturno".
// Rota '/' pública e estática (sem sessão, sem fetch dinâmico).
// Identidade: base sofisticada + accent esmeralda/mint (#7ee0a8) e
// secundário íris. Dark e light impecáveis via tokens semânticos.
// Movimento sutil via tw-animate-css + reveal on-scroll (IntersectionObserver).
// ============================================================

const REDES = ['Instagram', 'TikTok', 'YouTube', 'Kwai', 'Telegram'];

const FEATURES = [
  {
    icon: Wand2,
    title: 'Geração por IA',
    description:
      'Roteiros, narração, legendas e hashtags criados a partir do seu nicho e da sua voz de marca — não de templates genéricos.',
  },
  {
    icon: Send,
    title: 'Publicação automática',
    description:
      'A IA publica sozinha nas suas redes. Depois da configuração inicial, você não aperta mais nenhum botão.',
  },
  {
    icon: CalendarClock,
    title: 'Agendamento inteligente',
    description:
      'Calendário montado pela IA, nos melhores horários, com cadência consistente toda semana.',
  },
  {
    icon: Share2,
    title: 'Multi-rede',
    description:
      'Conecte Instagram, TikTok, YouTube, Kwai e Telegram e distribua de uma vez, no formato de cada uma.',
  },
  {
    icon: Mic,
    title: 'Sua voz, escalada',
    description:
      'O conteúdo soa como você: tom, vocabulário e ângulo treinados na sua marca pessoal.',
  },
  {
    icon: Repeat2,
    title: 'Consistência sem esforço',
    description:
      'Apareça todos os dias para construir autoridade — sem depender de inspiração ou tempo livre.',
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

const PAIN = [
  'Você senta para gravar e a inspiração não vem.',
  'O dia acaba e o post de novo ficou para amanhã.',
  'Editar, legendar e escolher hashtag consome horas.',
  'Sua marca some do feed — e o algoritmo te esquece.',
] as const;

const GAIN = [
  'Conteúdo pronto e agendado antes de você acordar.',
  'Sua marca aparece todos os dias, sem falhar.',
  'Roteiro, narração, legenda e hashtag feitos pela IA.',
  'Horas livres de volta para o que só você faz.',
] as const;

const TESTIMONIALS = [
  {
    quote:
      'Saí de postar 2x por semana para todos os dias. Em dois meses minha audiência dobrou — e eu não gravo mais nada manualmente.',
    name: 'Marina Couto',
    role: 'Criadora · nicho de finanças',
    initials: 'MC',
  },
  {
    quote:
      'Gerencio 9 marcas na agência. O Postador entregou consistência que eu não conseguia nem com equipe. É o nosso diferencial agora.',
    name: 'Rafael Andrade',
    role: 'Sócio · agência de social media',
    initials: 'RA',
  },
  {
    quote:
      'O que mais me impressionou foi a voz: parece que fui eu que escrevi. Configurei uma vez e esqueci — no bom sentido.',
    name: 'Júlia Menezes',
    role: 'Coach · marca pessoal',
    initials: 'JM',
  },
] as const;

const FAQ = [
  {
    q: 'Preciso gravar vídeos ou criar os posts?',
    a: 'Não. A IA gera roteiro, narração, legendas, hashtags, imagens, carrosséis e reels pelo seu nicho e voz. Você só configura uma vez e acompanha.',
  },
  {
    q: 'Em quais redes ele publica?',
    a: `Instagram, TikTok, YouTube, Kwai e Telegram. Você conecta as contas que quiser e a IA distribui no formato de cada rede.`,
  },
  {
    q: 'Como o conteúdo soa como a minha marca?',
    a: 'Na configuração inicial você define nicho, tom de voz e referências. A IA usa isso para gerar conteúdo com o seu jeito — não textos genéricos.',
  },
  {
    q: 'Preciso de cartão de crédito para testar?',
    a: `Não. São ${TRIAL_DURATION_DAYS} dias grátis, sem cartão. Você só decide o plano depois de ver o resultado.`,
  },
  {
    q: 'Posso cancelar quando quiser?',
    a: 'Sim. Sem fidelidade e sem burocracia: você faz upgrade, downgrade ou cancela quando preferir.',
  },
  {
    q: 'Funciona para agências com várias marcas?',
    a: 'Sim. O plano Agency conecta mais contas e libera todos os formatos, ideal para gerenciar múltiplas marcas com consistência.',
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
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <SiteHeader />

      <main className="flex-1">
        {/* ===================== HERO (palco aurora) ===================== */}
        <section className="relative overflow-hidden">
          {/* Camadas de atmosfera: aurora, linha-grade, grão e brilho */}
          <div
            aria-hidden
            className="animate-aurora pointer-events-none absolute -top-40 left-1/2 size-[44rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle_at_center,var(--brand),transparent_62%)] opacity-25 blur-2xl"
          />
          <div
            aria-hidden
            className="animate-aurora-slow pointer-events-none absolute -top-20 right-[6%] size-[26rem] rounded-full bg-[radial-gradient(circle_at_center,var(--iris),transparent_60%)] opacity-20 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-line-grid opacity-[0.6] [mask-image:radial-gradient(80%_55%_at_50%_0%,black,transparent)]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-grain opacity-[0.18] mix-blend-overlay dark:opacity-[0.07]"
          />

          <div className="relative mx-auto w-full max-w-6xl px-4 pt-20 pb-12 sm:px-6 sm:pt-28 sm:pb-16">
            <div className="mx-auto max-w-3xl text-center">
              <Reveal>
                <Badge
                  variant="outline"
                  className="mb-6 gap-1.5 border-brand/30 bg-brand/10 text-brand shadow-sm shadow-brand/10 backdrop-blur"
                >
                  <span className="relative flex size-1.5">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-brand" />
                  </span>
                  Conteúdo no piloto automático
                </Badge>
              </Reveal>

              <Reveal delay={60}>
                <h1 className="font-heading text-[clamp(1.6rem,7.4vw,2.1rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-balance sm:text-6xl sm:leading-[1.02] md:text-7xl">
                  Sua marca postando todos os dias.{' '}
                  <span className="text-gradient-brand">Sem você apertar nenhum botão.</span>
                </h1>
              </Reveal>

              <Reveal delay={120}>
                <p className="mx-auto mt-6 max-w-2xl text-base text-muted-foreground text-pretty sm:text-lg">
                  A IA cria e publica seu conteúdo sozinha: roteiros, narração, legendas, hashtags,
                  carrosséis e reels — pelo seu nicho e sua voz. Construa autoridade postando todo
                  dia, sem gravar nada.
                </p>
              </Reveal>

              <Reveal delay={180}>
                <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Button
                    render={<Link href="/register" />}
                    size="lg"
                    className="shimmer-cta group h-12 w-full bg-brand px-7 text-base font-semibold text-brand-foreground shadow-lg shadow-brand/30 transition-all hover:bg-brand/90 hover:shadow-xl hover:shadow-brand/40 sm:w-auto"
                  >
                    Começar grátis — {TRIAL_DURATION_DAYS} dias sem cartão
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                  </Button>
                  <Button
                    render={<a href="#planos" />}
                    variant="outline"
                    size="lg"
                    className="h-12 w-full px-7 text-base backdrop-blur sm:w-auto"
                  >
                    Ver planos
                  </Button>
                </div>
              </Reveal>

              <Reveal delay={240}>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="size-3.5 text-brand" /> Sem cartão de crédito
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="size-3.5 text-brand" /> Cancele quando quiser
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="size-3.5 text-brand" /> Publica em {REDES.length} redes
                  </span>
                </div>
              </Reveal>
            </div>

            {/* Visual de produto */}
            <Reveal delay={120} className="mx-auto mt-16 max-w-4xl sm:mt-24">
              <ProductMock />
            </Reveal>
          </div>
        </section>

        {/* ===================== FAIXA DE REDES (marquee) ===================== */}
        <section aria-label="Redes sociais suportadas" className="border-y border-border/60 bg-muted/30 py-6">
          <p className="mb-4 text-center text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">
            Publica automaticamente em
          </p>
          <div className="marquee-mask relative flex overflow-hidden">
            <div className="animate-marquee flex shrink-0 items-center gap-12 pr-12">
              {[...REDES, ...REDES, ...REDES, ...REDES].map((rede, i) => (
                <span
                  key={`${rede}-${i}`}
                  className="font-heading text-lg font-semibold text-foreground/45 transition-colors hover:text-foreground/70"
                >
                  {rede}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== DOR → SOLUÇÃO ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="mb-4">
              Antes & depois
            </Badge>
            <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              O problema nunca foi falta de talento. Foi o tempo.
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Postar todo dia, sozinho, é insustentável. Veja o que muda quando a IA assume o
              trabalho repetitivo.
            </p>
          </Reveal>

          <div className="mt-12 grid gap-5 md:grid-cols-2">
            {/* Dor */}
            <Reveal>
              <div className="h-full rounded-3xl border border-border bg-card/50 p-6 ring-1 ring-foreground/5 sm:p-8">
                <div className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <span className="flex size-8 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Frown className="size-4" />
                  </span>
                  Fazendo na mão
                </div>
                <ul className="flex flex-col gap-3.5">
                  {PAIN.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm text-muted-foreground">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>

            {/* Solução */}
            <Reveal delay={100}>
              <div className="relative h-full overflow-hidden rounded-3xl border border-brand/30 bg-brand/[0.06] p-6 ring-1 ring-brand/20 sm:p-8">
                <div
                  aria-hidden
                  className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-brand/20 blur-3xl"
                />
                <div className="relative mb-5 inline-flex items-center gap-2 text-sm font-semibold text-brand">
                  <span className="flex size-8 items-center justify-center rounded-xl bg-brand/15 text-brand">
                    <Smile className="size-4" />
                  </span>
                  Com o Postador Automático
                </div>
                <ul className="relative flex flex-col gap-3.5">
                  {GAIN.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm font-medium text-foreground">
                      <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          </div>
        </section>

        {/* ===================== FEATURES ===================== */}
        <section id="recursos" className="border-y border-border/60 bg-muted/20">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="mb-4">
                Recursos
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Tudo para crescer no automático
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Da ideia à publicação, sem trabalho manual. A IA cuida do conteúdo enquanto você
                cuida do negócio.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature, i) => (
                <Reveal key={feature.title} delay={(i % 3) * 80}>
                  <Card className="group h-full border-border/80 transition-all duration-300 hover:-translate-y-1 hover:border-brand/40 hover:shadow-xl hover:shadow-brand/5">
                    <CardHeader>
                      <span className="flex size-11 items-center justify-center rounded-2xl bg-brand/10 text-brand transition-colors group-hover:bg-brand/15">
                        <feature.icon className="size-5" />
                      </span>
                      <CardTitle className="mt-4 text-lg">{feature.title}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm leading-relaxed text-muted-foreground">{feature.description}</p>
                    </CardContent>
                  </Card>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== COMO FUNCIONA ===================== */}
        <section id="como-funciona" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="mb-4">
              Como funciona
            </Badge>
            <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              Em 3 passos. Depois é só deixar rodar.
            </h2>
          </Reveal>

          <div className="relative mt-16 grid gap-6 md:grid-cols-3 md:gap-5">
            {/* spine animada conectando os passos (desktop) */}
            <div
              aria-hidden
              className="animate-trace pointer-events-none absolute left-[16.6%] right-[16.6%] top-8 hidden h-px bg-[linear-gradient(90deg,transparent,var(--brand)_20%,var(--iris)_50%,var(--brand)_80%,transparent)] opacity-70 md:block"
            />
            {STEPS.map((step, index) => (
              <Reveal key={step.title} delay={index * 120} className="relative">
                <div className="group relative h-full overflow-hidden rounded-3xl border border-border/70 bg-card/60 p-6 ring-1 ring-foreground/5 transition-all hover:-translate-y-1 hover:border-brand/40 hover:shadow-xl hover:shadow-brand/5 sm:p-7">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -right-6 -top-8 font-heading text-[7rem] font-bold leading-none text-brand/[0.07] transition-colors group-hover:text-brand/[0.12]"
                  >
                    {index + 1}
                  </span>
                  <div className="relative flex size-14 items-center justify-center rounded-2xl border border-brand/30 bg-background text-brand shadow-lg shadow-brand/10">
                    <step.icon className="size-6" />
                  </div>
                  <h3 className="relative mt-5 font-heading text-lg font-semibold">{step.title}</h3>
                  <p className="relative mt-2 text-sm leading-relaxed text-muted-foreground">
                    {step.description}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ===================== SHOWCASE (bento) ===================== */}
        <section className="relative overflow-hidden border-y border-border/60 bg-muted/20">
          <div
            aria-hidden
            className="pointer-events-none absolute -left-20 top-1/3 size-72 rounded-full bg-brand/10 blur-3xl"
          />
          <div className="relative mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="mb-4">
                Por dentro
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Uma máquina de conteúdo trabalhando por você
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Tudo conectado: a IA entende sua marca, gera nos formatos certos e publica sozinha —
                enquanto você acompanha os resultados.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:grid-rows-2">
              {/* Card grande — voz da marca */}
              <Reveal className="lg:col-span-2 lg:row-span-2">
                <div className="border-gradient relative flex h-full flex-col justify-between overflow-hidden rounded-3xl bg-card/70 p-7 ring-1 ring-foreground/5 sm:p-9">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -right-10 -top-10 size-52 rounded-full bg-brand/15 blur-3xl"
                  />
                  <div className="relative">
                    <span className="flex size-11 items-center justify-center rounded-2xl bg-brand/12 text-brand">
                      <Mic className="size-5" />
                    </span>
                    <h3 className="mt-5 font-heading text-xl font-semibold sm:text-2xl">
                      Treinada na sua voz, não em templates
                    </h3>
                    <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
                      Defina nicho, tom e referências uma vez. Cada post sai com o seu jeito de
                      falar — pronto para publicar.
                    </p>
                  </div>
                  {/* "chips" de formatos gerados */}
                  <div className="relative mt-7 flex flex-wrap gap-2">
                    {['Roteiro', 'Narração', 'Legenda', 'Hashtags', 'Carrossel', 'Reel', 'Imagem'].map(
                      (chip) => (
                        <span
                          key={chip}
                          className="rounded-full border border-brand/25 bg-brand/8 px-3 py-1 text-xs font-medium text-brand"
                        >
                          {chip}
                        </span>
                      ),
                    )}
                  </div>
                </div>
              </Reveal>

              {/* Card — agendamento */}
              <Reveal delay={80}>
                <div className="relative flex h-full flex-col gap-3 overflow-hidden rounded-3xl border border-border/70 bg-card/60 p-6 ring-1 ring-foreground/5">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-iris/15 text-iris">
                    <CalendarClock className="size-5" />
                  </span>
                  <h3 className="font-heading text-base font-semibold">Calendário no automático</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Cadência semanal montada pela IA, nos melhores horários de cada rede.
                  </p>
                </div>
              </Reveal>

              {/* Card — métrica em destaque */}
              <Reveal delay={140}>
                <div className="relative flex h-full flex-col justify-center gap-1 overflow-hidden rounded-3xl border border-brand/30 bg-brand/[0.06] p-6 ring-1 ring-brand/15">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -bottom-8 -right-6 size-28 rounded-full bg-brand/20 blur-2xl"
                  />
                  <p className="relative font-heading text-4xl font-semibold tracking-tight text-brand">
                    +14h
                  </p>
                  <p className="relative text-sm text-muted-foreground">
                    economizadas por semana, em média
                  </p>
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        {/* ===================== PLANOS ===================== */}
        <section id="planos" className="border-y border-border/60 bg-muted/20">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="mb-4">
                Planos
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Planos que cabem no seu momento
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Comece com {TRIAL_DURATION_DAYS} dias grátis, sem cartão de crédito. Faça upgrade
                quando quiser.
              </p>
            </Reveal>

            <div className="mt-14 grid items-stretch gap-6 lg:grid-cols-3">
              {PURCHASABLE_PLANS.map((planKey, i) => {
                const plan = PLANS[planKey];
                const isPopular = planKey === 'pro';
                return (
                  <Reveal key={planKey} delay={i * 90} className="h-full">
                    <Card
                      className={
                        isPopular
                          ? 'border-gradient relative h-full bg-card/90 shadow-2xl shadow-brand/10 ring-2 ring-brand/40 backdrop-blur lg:-translate-y-4'
                          : 'relative h-full transition-colors hover:border-brand/30'
                      }
                    >
                      {isPopular && (
                        <>
                          <div
                            aria-hidden
                            className="pointer-events-none absolute -top-12 left-1/2 size-40 -translate-x-1/2 rounded-full bg-brand/20 blur-3xl"
                          />
                          <div className="absolute right-4 top-4">
                            <Badge className="bg-brand text-brand-foreground shadow-sm shadow-brand/30">
                              Mais popular
                            </Badge>
                          </div>
                        </>
                      )}
                      <CardHeader>
                        <CardTitle className="text-xl">{plan.label}</CardTitle>
                        <CardDescription>{planTagline(planKey)}</CardDescription>
                        <div className="mt-3 flex items-baseline gap-1">
                          <span className="font-heading text-4xl font-semibold tracking-tight">
                            {formatPriceBRL(plan.priceMonthly)}
                          </span>
                          <span className="text-sm text-muted-foreground">/mês</span>
                        </div>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col gap-5">
                        <ul className="flex flex-1 flex-col gap-3 text-sm">
                          <li className="flex items-start gap-2.5">
                            <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                            <span>
                              Até <strong>{plan.maxAccounts}</strong> contas sociais conectadas
                            </span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                            <span>Formatos: {plan.allowedFormats.map((f) => FORMAT_LABELS[f]).join(', ')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                            <span>
                              {Number.isFinite(plan.regenerationsPerMonth)
                                ? `${plan.regenerationsPerMonth} regenerações por mês`
                                : 'Regenerações ilimitadas'}
                            </span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                            <span>Geração e publicação automática por IA</span>
                          </li>
                        </ul>
                        <Button
                          render={<Link href="/register" />}
                          size="lg"
                          className={
                            isPopular
                              ? 'h-10 w-full bg-brand font-semibold text-brand-foreground shadow-lg shadow-brand/25 hover:bg-brand/90'
                              : 'h-10 w-full'
                          }
                          variant={isPopular ? 'default' : 'outline'}
                        >
                          Começar grátis
                        </Button>
                      </CardContent>
                    </Card>
                  </Reveal>
                );
              })}
            </div>
            <p className="mt-7 text-center text-xs text-muted-foreground">
              Todos os planos incluem {TRIAL_DURATION_DAYS} dias de teste grátis, sem cartão.
            </p>
          </div>
        </section>

        {/* ===================== PROVA SOCIAL ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="mb-4">
              Quem usa, recomenda
            </Badge>
            <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              Criadores e agências que pararam de postar na mão
            </h2>
          </Reveal>

          <div className="mt-14 grid gap-5 md:grid-cols-3">
            {TESTIMONIALS.map((t, i) => (
              <Reveal key={t.name} delay={i * 90} className="h-full">
                <figure className="flex h-full flex-col gap-5 rounded-3xl border border-border bg-card/60 p-6 ring-1 ring-foreground/5 transition-colors hover:border-brand/30">
                  <blockquote className="flex-1 text-sm leading-relaxed text-foreground/90">
                    “{t.quote}”
                  </blockquote>
                  <figcaption className="flex items-center gap-3 border-t border-border/60 pt-4">
                    <span className="flex size-10 items-center justify-center rounded-full bg-gradient-to-tr from-brand to-iris text-sm font-semibold text-brand-foreground">
                      {t.initials}
                    </span>
                    <div className="leading-tight">
                      <p className="text-sm font-semibold">{t.name}</p>
                      <p className="text-xs text-muted-foreground">{t.role}</p>
                    </div>
                  </figcaption>
                </figure>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ===================== FAQ ===================== */}
        <section id="faq" className="border-t border-border/60 bg-muted/20">
          <div className="mx-auto w-full max-w-3xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="text-center">
              <Badge variant="outline" className="mb-4">
                Perguntas frequentes
              </Badge>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Ainda com dúvidas?
              </h2>
            </Reveal>

            <div className="mt-12 divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card/50">
              {FAQ.map((item, i) => (
                <Reveal key={item.q} delay={Math.min(i, 4) * 50}>
                  <details className="group px-5 py-4 sm:px-6 [&_summary::-webkit-details-marker]:hidden">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-heading text-base font-medium">
                      {item.q}
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-all group-open:rotate-45 group-open:border-brand/40 group-open:text-brand">
                        <span className="text-lg leading-none">+</span>
                      </span>
                    </summary>
                    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{item.a}</p>
                  </details>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== CTA FINAL (palco escuro) ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
          <Reveal>
            <div className="relative overflow-hidden rounded-[2.25rem] bg-[oklch(0.18_0.03_168)] px-6 py-16 text-center ring-1 ring-foreground/10 sm:px-12 sm:py-24">
              {/* aurora dentro do palco */}
              <div
                aria-hidden
                className="animate-aurora pointer-events-none absolute -top-24 left-1/2 size-[34rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle_at_center,oklch(0.85_0.16_162),transparent_62%)] opacity-30 blur-2xl"
              />
              <div
                aria-hidden
                className="animate-aurora-slow pointer-events-none absolute bottom-0 right-[8%] size-72 rounded-full bg-[radial-gradient(circle_at_center,oklch(0.68_0.16_282),transparent_60%)] opacity-25 blur-3xl"
              />
              <div aria-hidden className="pointer-events-none absolute inset-0 bg-line-grid opacity-[0.5] [mask-image:radial-gradient(70%_70%_at_50%_50%,black,transparent)]" />
              <div aria-hidden className="pointer-events-none absolute inset-0 bg-grain opacity-[0.12] mix-blend-overlay" />

              <div className="relative mx-auto max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[oklch(0.85_0.16_162)]/30 bg-[oklch(0.85_0.16_162)]/10 px-3 py-1 text-xs font-medium text-[oklch(0.88_0.14_162)]">
                  <Clock3 className="size-3.5" />
                  Configure uma vez. Esqueça o resto.
                </span>
                <h2 className="mt-5 font-heading text-3xl font-semibold tracking-tight text-balance text-[oklch(0.98_0.01_150)] sm:text-4xl md:text-5xl">
                  Pare de postar manualmente.{' '}
                  <span className="bg-[linear-gradient(100deg,oklch(0.88_0.16_162),oklch(0.72_0.15_282))] bg-clip-text text-transparent">
                    Comece hoje.
                  </span>
                </h2>
                <p className="mx-auto mt-4 max-w-xl text-pretty text-[oklch(0.85_0.02_160)]">
                  Deixe a IA construir sua autoridade todos os dias. {TRIAL_DURATION_DAYS} dias
                  grátis, sem cartão de crédito.
                </p>
                <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Button
                    render={<Link href="/register" />}
                    size="lg"
                    className="shimmer-cta group h-12 w-full bg-[oklch(0.85_0.16_162)] px-7 text-base font-semibold text-[oklch(0.18_0.05_168)] shadow-lg shadow-[oklch(0.85_0.16_162)]/30 hover:opacity-95 sm:w-auto"
                  >
                    Começar grátis agora
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                  </Button>
                  <Button
                    render={<Link href="/login" />}
                    variant="outline"
                    size="lg"
                    className="h-12 w-full border-[oklch(0.98_0.01_150)]/20 bg-transparent px-7 text-base text-[oklch(0.95_0.01_150)] hover:bg-[oklch(0.98_0.01_150)]/10 hover:text-[oklch(0.98_0.01_150)] sm:w-auto"
                  >
                    Já tenho conta
                  </Button>
                </div>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      {/* ===================== FOOTER ===================== */}
      <footer className="border-t border-border/60">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-5 px-4 py-10 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-tr from-brand to-iris text-brand-foreground">
              <Sparkles className="size-3.5" />
            </span>
            <span className="font-heading font-semibold text-foreground">Postador Automático</span>
          </div>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <a href="#recursos" className="transition-colors hover:text-foreground">Recursos</a>
            <a href="#planos" className="transition-colors hover:text-foreground">Planos</a>
            <a href="#faq" className="transition-colors hover:text-foreground">FAQ</a>
            <Link href="/login" className="transition-colors hover:text-foreground">Entrar</Link>
          </nav>
          <p className="text-center text-xs sm:text-right">
            &copy; {year} Postador Automático.
            <br className="sm:hidden" /> Publica em {REDES.join(', ')}.
          </p>
        </div>
      </footer>
    </div>
  );
}
