import Link from 'next/link';
import type { Metadata } from 'next';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarClock,
  Check,
  ClipboardList,
  Clock3,
  Feather,
  FileText,
  Fingerprint,
  Frown,
  Lock,
  MessageCircle,
  Radar,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Target,
  TrendingUp,
  UserSearch,
  Wand2,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Reveal } from '@/components/landing/reveal';
import { SiteHeader } from '@/components/landing/site-header';
import { Hero } from '@/components/landing/hero';
import { SupportedNetworks } from '@/components/landing/supported-networks';
import { MotionProvider } from '@/components/landing/motion-provider';
import { HowItWorks } from '@/components/landing/how-it-works';
import { OperationModes } from '@/components/landing/operation-modes';
import { BeforeAfter } from '@/components/landing/before-after';
import {
  PLANS,
  PURCHASABLE_PLANS,
  TRIAL_DURATION_DAYS,
  formatPriceBRL,
  type ContentFormat,
  type PurchasablePlan,
} from '@/lib/plans';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
} from '@/lib/platforms';
import { buildLandingJsonLd, siteUrl } from '@/lib/seo';

// W-54 — canonical SÓ da home (no layout seria herdado por todas as rotas).
export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

// ============================================================
// LANDING PAGE PÚBLICA — redesign premium "Nebula" (W-23).
// Tema dark ciano+violeta escopado em .lp-premium (não afeta o painel).
// Posicionamento: estrategista digital automatizado (não "só um agendador").
// Copy persuasiva sem provas falsas; planos em escada; schema FAQ p/ SEO.
// Rota '/' pública e estática. CTAs (/register,/login) e âncoras preservados.
// ============================================================

// D1 (M-108) — HONESTIDADE: o motor só publica de fato nas redes 'ready'
// (Instagram, Threads, YouTube Shorts). TikTok/LinkedIn estão 'credential' —
// aguardando aprovação das APIs oficiais, sem prazo implícito. Derivamos as
// listas de platforms.ts (fonte de verdade) em vez de arrays hardcoded.
const REDES_PUBLICA = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'ready',
).map((p) => PLATFORM_LABEL[p]);
const REDES_AGUARDANDO = SUPPORTED_PLATFORMS.filter(
  (p) => PLATFORM_AUTOMATION[p] === 'credential',
).map((p) => PLATFORM_LABEL[p]);

// ---- Problema (dores) ----
const PAIN = [
  'A pauta da semana sempre fica para a última hora — ou não sai.',
  'A tendência você descobre quando ela já passou.',
  'Cada rede pede um formato diferente e o dia não estica.',
  'As métricas ficam paradas no painel, sem virar decisão.',
] as const;

const GAIN = [
  'A pauta nasce do que está em alta nos últimos 7 dias.',
  'O calendário segue cheio, com ou sem o seu dia corrido.',
  'A mesma ideia chega adaptada ao formato de cada rede.',
  'Os números viram ajuste real na próxima estratégia.',
] as const;

// ---- Funcionalidades ----
// D7 (M-108) — enriquece o item de reel e adiciona o post de texto nativo do
// Threads como funcionalidade separada (texto puro não entra na matriz de
// formatos por plano — é opcional e keyed por conta, não por ContentFormat).
const FEATURES = [
  { icon: ClipboardList, title: 'Briefing guiado da marca' },
  { icon: UserSearch, title: 'Análise de perfil e autoridade' },
  { icon: Radar, title: 'Tendências dos últimos 7 dias' },
  { icon: Target, title: 'Estratégia de conteúdo por nicho' },
  { icon: CalendarClock, title: 'Calendário editorial automático' },
  { icon: Wand2, title: 'Geração de posts multiformato' },
  { icon: Sparkles, title: 'Reels animados com narração e legendas sincronizadas' },
  { icon: Feather, title: 'Posts de texto nativos no Threads — em todos os planos (opcional, cadência configurável)' },
  { icon: SlidersHorizontal, title: 'Três modos de publicação' },
  { icon: ShieldCheck, title: 'Curadoria por nota de qualidade' },
  { icon: Send, title: `Publicação automática em ${REDES_PUBLICA.length} redes sociais` },
  { icon: BarChart3, title: 'Painel de métricas em tempo real' },
  { icon: FileText, title: 'Relatório semanal de desempenho' },
  { icon: MessageCircle, title: 'Respostas automáticas a comentários' },
] as const;

// ---- Diferenciais ----
const DIFERENCIAIS = [
  'Pensa a estratégia antes de criar — não espera você entregar a ideia pronta.',
  'Usa tendências reais e recentes como base da pauta, não modelos genéricos.',
  'Adapta a mesma mensagem ao formato nativo de cada rede.',
  'Fecha o ciclo: o que as métricas mostram volta para a próxima estratégia.',
  'Você controla o nível de automação por nota de qualidade, sem perder o comando.',
  'Responde comentários e mantém a presença viva entre as publicações.',
] as const;

// ---- Conselho de Especialistas (M-46) — copy SEGURA: métodos, não endosso ----
const COUNCIL = [
  { icon: Feather, title: 'Copy & Hooks', description: 'Ganchos que param o scroll e cada linha puxando a próxima — com prova concreta, não promessa vazia.' },
  { icon: BookOpen, title: 'Storytelling', description: 'História com começo, virada e desfecho que prende do primeiro slide ao último — não lista genérica.' },
  { icon: Fingerprint, title: 'Marca & Voz', description: 'Voz consistente e reconhecível: dá pra saber que é seu mesmo sem ver o @.' },
  { icon: TrendingUp, title: 'Crescimento', description: 'Conteúdo feito pra salvar, comentar e compartilhar — engajamento que vira audiência.' },
] as const;

// ---- Benefícios ----
const BENEFICIOS = [
  'Recupera as horas que iam para pesquisa, criação e agendamento.',
  // D1 (M-108) — sem número fixo: mantém ativas as redes com publicação oficial.
  'Mantém suas redes conectadas ativas com a mesma frequência, toda semana.',
  'Publica com base em dados e tendências, não na pressa de última hora.',
  'Enxerga o que funciona — formatos, horários e temas — em um relatório claro.',
  'Mantém uma voz de marca consistente em todos os canais.',
  'Escolhe o quanto quer se envolver: do piloto automático ao controle total.',
] as const;

// ---- Público ----
const PUBLICO = [
  'Criadores e profissionais autônomos que vendem a própria autoridade',
  'Donos de pequenos negócios sem equipe de marketing dedicada',
  // W-54 — só redes com publicação 'ready' (LinkedIn aguarda a API oficial).
  'Especialistas e consultores construindo autoridade no Instagram e no Threads',
  'Infoprodutores e mentores que precisam de pauta constante',
  'Agências que querem escalar a produção sem inchar a operação',
  'Quem já tem o que dizer, mas não tem tempo para a rotina de publicação',
] as const;

// ---- Prova de valor (HONESTA — sem depoimentos/números inventados) ----
const PROOF = [
  { icon: Radar, title: 'Pauta do momento', description: 'Pesquisa o que está em alta no seu nicho nos últimos 7 dias — não conteúdo genérico.' },
  { icon: ShieldCheck, title: 'Qualidade auditada', description: 'Cada post recebe nota de 0 a 100 antes de ir ao ar, no modo que você escolher.' },
  // D1 (M-108) — descrição derivada: publicação oficial nas redes 'ready';
  // TikTok/LinkedIn aguardando aprovação das APIs oficiais (não incluídas aqui).
  { icon: Send, title: 'Publicação real', description: `Conexão e publicação oficial em ${REDES_PUBLICA.join(', ')}.` },
  { icon: TrendingUp, title: 'Decisão por dados', description: 'Métricas e relatório semanal realimentam a estratégia do próximo ciclo.' },
] as const;

const TRUST = [
  { icon: Lock, title: 'Conexão oficial, sem senha', description: 'Suas contas conectam pelos canais oficiais de cada rede — você nunca entrega senha.' },
  { icon: SlidersHorizontal, title: 'Você no controle', description: 'Três modos de publicação: do piloto automático ao manual com aprovação total.' },
  { icon: ShieldCheck, title: 'Sem promessa vazia', description: 'Entregamos estratégia, produção e dados — sem prometer viralização ou número de seguidores.' },
] as const;

// ---- FAQ (+ schema) ----
const FAQ = [
  { q: 'A IA publica sozinha sem eu ver?', a: 'Só se você escolher o modo automático. Há também o semiautomático com curadoria por nota e o manual, com aprovação total sua.' },
  { q: 'Como funciona a curadoria por nota de qualidade?', a: 'Cada post recebe uma nota; no modo semiautomático, você define o limite a partir do qual a publicação é liberada automaticamente.' },
  // D1 (M-108) — resposta HONESTA (corrige também o JSON-LD gerado do FAQ):
  // publicação automática só nas redes 'ready'; TikTok/LinkedIn aguardam
  // aprovação das APIs oficiais (sem prazo prometido).
  { q: 'Quais redes são atendidas?', a: `Publicação automática em ${REDES_PUBLICA.join(', ')}, com o conteúdo adaptado ao formato de cada uma. ${REDES_AGUARDANDO.join(' e ')} estão em preparação, aguardando aprovação das APIs oficiais.` },
  { q: 'De onde vêm as tendências usadas na pauta?', a: 'De uma pesquisa do que está em alta no seu nicho dentro dos últimos 7 dias, para a pauta refletir o momento atual.' },
  { q: 'Vocês prometem viralização ou número de seguidores?', a: 'Não. Entregamos estratégia, produção e dados; o resultado depende do seu nicho, mercado e consistência.' },
  { q: 'Preciso saber de marketing para usar?', a: 'Não. O briefing guiado conduz a configuração e a IA cuida da parte estratégica e operacional.' },
  { q: 'Quais métricas eu acompanho?', a: 'Alcance, engajamento, salvamentos, novos seguidores e os melhores horários e formatos para o seu público.' },
  { q: 'Minhas contas ficam seguras?', a: 'A conexão é oficial via cada plataforma — sem compartilhar sua senha. A publicação segue as regras e o modo que você definir.' },
  { q: 'A ferramenta responde comentários?', a: 'Sim, responde a comentários para manter a presença ativa entre as publicações, dentro das regras que você definir.' },
  { q: 'Posso cancelar quando quiser?', a: `Sim. Sem fidelidade: upgrade, downgrade ou cancelamento quando preferir. O teste é de ${TRIAL_DURATION_DAYS} dias, sem cartão.` },
] as const;

const FORMAT_LABEL: Record<ContentFormat, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reels',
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

/** Bullets em escada: o que cada plano entrega, com o delta explícito. */
function planBullets(plan: PurchasablePlan): string[] {
  const cfg = PLANS[plan];
  const accounts = `${cfg.maxAccounts} ${cfg.maxAccounts === 1 ? 'conta conectada' : 'contas conectadas'}`;
  const regen = Number.isFinite(cfg.regenerationsPerMonth)
    ? `${cfg.regenerationsPerMonth} regenerações por mês`
    : 'Regenerações ilimitadas';

  if (plan === 'starter') {
    const formats = `Formatos: ${cfg.allowedFormats.map((f) => FORMAT_LABEL[f]).join(', ')}`;
    return [
      'Estrategista completo: briefing, tendências e métricas',
      // D1 (M-108) — número derivado das redes com publicação oficial ('ready').
      `Publicação automática em ${REDES_PUBLICA.length} redes sociais`,
      accounts,
      formats,
      regen,
    ];
  }
  if (plan === 'pro') {
    return ['Tudo do Starter, mais:', accounts, 'Carrosséis liberados', regen];
  }
  // agency
  return ['Tudo do Pro, mais:', accounts, 'Reels liberados', regen];
}

export default function LandingPage() {
  const year = new Date().getFullYear();

  // Schema FAQPage (SEO — rich results). Gerado do array FAQ.
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
  // W-54 — Organization + SoftwareApplication com ofertas derivadas de PLANS.
  const appJsonLd = buildLandingJsonLd(siteUrl());

  return (
    <div className="lp-premium flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(appJsonLd) }}
      />
      <MotionProvider>
      <SiteHeader />

      <main className="flex-1">
        {/* ===================== HERO ===================== */}
        <Hero />

        {/* ===================== PROVA DE INTEGRAÇÃO ===================== */}
        <SupportedNetworks />

        {/* ===================== PROBLEMA → SOLUÇÃO ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              O problema
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              Você não tem um problema de criatividade. Tem um problema de tempo.
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              {/* W-54 — contagem derivada das redes 'ready' (platforms.ts). */}
              Manter {REDES_PUBLICA.length} redes ativas exige pesquisar tendências, planejar a pauta, criar,
              agendar, publicar e ainda ler métricas toda semana. Sozinho, isso vira trabalho de
              tempo integral.
            </p>
          </Reveal>

          <div className="mt-12 grid gap-5 md:grid-cols-2">
            <Reveal>
              <div className="h-full rounded-3xl border border-border bg-card/40 p-6 sm:p-8">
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

            <Reveal delay={100}>
              <div className="border-gradient relative h-full overflow-hidden rounded-3xl bg-brand/[0.06] p-6 sm:p-8">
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

        {/* ===================== SOLUÇÃO ===================== */}
        <section className="border-y border-border/60 bg-card/30">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 sm:py-28 lg:grid-cols-2">
            <Reveal>
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                A solução
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                Um time de estratégia, criação e análise rodando o tempo inteiro
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Em vez de mais uma ferramenta para você operar, é um estrategista que opera por
                você — do entendimento da marca até a otimização baseada nos números reais de
                cada post.
              </p>
              <ul className="mt-7 flex flex-col gap-3">
                {[
                  'Entende sua marca, voz e autoridade antes de criar qualquer coisa',
                  'Baseia a pauta em tendências reais dos últimos 7 dias, não em achismo',
                  'Cria e adapta cada peça para o formato de cada rede',
                  'Publica no modo que você escolher e devolve os dados que importam',
                  'Aprende com o que funcionou e ajusta a estratégia sozinho',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3 text-sm text-foreground/85">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                    {item}
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={120}>
              <div className="grid grid-cols-2 gap-4">
                {[
                  { icon: ClipboardList, label: 'Entende a marca' },
                  { icon: Radar, label: 'Lê o que está em alta' },
                  { icon: Wand2, label: 'Cria e adapta' },
                  { icon: TrendingUp, label: 'Otimiza com dados' },
                ].map((node, i) => (
                  <div
                    key={node.label}
                    className={`flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/60 p-5 ${i % 2 === 1 ? 'mt-6' : ''}`}
                  >
                    <span className="flex size-10 items-center justify-center rounded-xl bg-brand/12 text-brand">
                      <node.icon className="size-5" />
                    </span>
                    <span className="text-sm font-medium text-foreground">{node.label}</span>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        {/* ===================== COMO FUNCIONA (7 etapas) ===================== */}
        <section id="como-funciona" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              Como funciona
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              Sete etapas, do briefing ao ajuste fino
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Um fluxo contínuo que conecta estratégia, produção e dados. Você acompanha; a IA
              executa. Cada etapa alimenta a próxima.
            </p>
          </Reveal>

          <div className="mt-14">
            <HowItWorks />
          </div>
        </section>

        {/* ===================== FUNCIONALIDADES (12) ===================== */}
        <section id="recursos" className="border-y border-border/60 bg-card/30">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                Funcionalidades
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                Tudo o que um estrategista digital faz, em um só lugar
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Cada função foi desenhada para tirar uma tarefa manual do seu dia.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature, i) => (
                <Reveal key={feature.title} delay={(i % 3) * 70}>
                  <div className="group flex h-full items-center gap-3.5 rounded-2xl border border-border/70 bg-card/50 p-4 transition-all hover:-translate-y-0.5 hover:border-brand/40">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand transition-colors group-hover:bg-brand/15">
                      <feature.icon className="size-5" />
                    </span>
                    <span className="text-sm font-medium leading-tight text-foreground">
                      {feature.title}
                    </span>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== DIFERENCIAIS ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              Diferenciais
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              Não é um agendador. É a estratégia que vem antes do agendamento.
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Agendadores guardam o que você já criou. Aqui, a decisão do que postar, por que e em
              que formato vem da própria ferramenta.
            </p>
          </Reveal>

          <div className="mt-12 grid gap-4 md:grid-cols-2">
            {DIFERENCIAIS.map((item, i) => (
              <Reveal key={item} delay={(i % 2) * 90} dir={i % 2 === 0 ? 'left' : 'right'}>
                <div className="flex h-full items-start gap-3.5 rounded-2xl border border-border/70 bg-card/50 p-5">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand/12 text-brand">
                    <Check className="size-4" />
                  </span>
                  <p className="text-sm leading-relaxed text-foreground/90">{item}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ===================== CONSELHO DE ESPECIALISTAS (M-46) ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal>
            <div className="border-gradient relative overflow-hidden rounded-[2.25rem] bg-card/60 px-6 py-14 sm:px-12 sm:py-16">
              <div
                aria-hidden
                className="pointer-events-none absolute -right-16 -top-16 size-72 rounded-full bg-brand/15 blur-3xl"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute -bottom-20 left-[10%] size-64 rounded-full bg-iris/15 blur-3xl"
              />

              <div className="relative mx-auto max-w-2xl text-center">
                <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                  O motor por dentro
                </Badge>
                <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                  Seu conteúdo escrito pelos{' '}
                  <span className="text-gradient-brand">métodos das maiores mentes</span> da criação
                </h2>
                <p className="mt-4 text-muted-foreground text-pretty">
                  Nada de &ldquo;IA genérica&rdquo;. Cada post passa por um conselho de especialistas
                  — copy, storytelling, marca e crescimento — construído sobre os frameworks
                  consagrados que formaram os maiores criadores e marcas do mundo. O motor escreve,
                  se autocritica na régua de cada especialista e reescreve até passar.
                </p>
              </div>

              <div className="relative mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {COUNCIL.map((node, i) => (
                  <Reveal key={node.title} delay={(i % 4) * 70}>
                    <div className="flex h-full flex-col gap-3 rounded-2xl border border-border/70 bg-card/60 p-6">
                      <span className="flex size-10 items-center justify-center rounded-xl bg-brand/12 text-brand">
                        <node.icon className="size-5" />
                      </span>
                      <h3 className="font-heading text-base font-semibold text-foreground">
                        {node.title}
                      </h3>
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {node.description}
                      </p>
                    </div>
                  </Reveal>
                ))}
              </div>

              <div className="relative mt-9 flex justify-center">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3.5 py-1.5 text-xs font-medium text-brand">
                  <Sparkles className="size-3.5" />
                  Conselho de Especialistas · escreve → critica → reescreve sozinho
                </span>
              </div>
            </div>
          </Reveal>
        </section>

        {/* ===================== MODOS DE OPERAÇÃO ===================== */}
        <section className="border-y border-border/60 bg-card/30">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                Modos de operação
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                Você decide o quanto a plataforma age sozinha
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Do piloto automático ao controle total — troque o modo e veja o fluxo de
                aprovação mudar.
              </p>
            </Reveal>

            <div className="mt-12">
              <OperationModes />
            </div>
          </div>
        </section>

        {/* ===================== BENEFÍCIOS ===================== */}
        <section className="border-y border-border/60 bg-card/30">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                Benefícios
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                Menos operação manual, mais presença com intenção
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                O ganho não é só tempo livre — é consistência e decisões guiadas por dados.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {BENEFICIOS.map((item, i) => (
                <Reveal key={item} delay={(i % 3) * 80}>
                  <div className="flex h-full flex-col gap-3 rounded-2xl border border-border/70 bg-card/50 p-6">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-brand/12 text-brand">
                      <Check className="size-5" />
                    </span>
                    <p className="text-sm leading-relaxed text-foreground/90">{item}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== PÚBLICO ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              Para quem é
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              Feito para quem precisa de presença digital sem virar funcionário dela
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Se manter as redes ativas compete com o trabalho que de fato gera receita, este é o
              seu lugar.
            </p>
          </Reveal>

          <div className="mt-12 grid gap-3 sm:grid-cols-2">
            {PUBLICO.map((item, i) => (
              <Reveal key={item} delay={(i % 2) * 80}>
                <div className="flex h-full items-center gap-3 rounded-2xl border border-border/70 bg-card/50 p-4">
                  <Check className="size-4 shrink-0 text-brand" />
                  <span className="text-sm text-foreground/90">{item}</span>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ===================== COMPARAÇÃO ANTES/DEPOIS ===================== */}
        <section className="border-y border-border/60 bg-card/30">
          <div className="mx-auto w-full max-w-5xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                Antes e depois
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                A diferença entre operar as redes e ser dono da estratégia
              </h2>
            </Reveal>

            <div className="mt-12">
              <BeforeAfter />
            </div>
          </div>
        </section>

        {/* ===================== PROVA DE VALOR (honesta) ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="mx-auto max-w-2xl text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              Por que confiar
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              Prova está no produto, não em promessa
            </h2>
            <p className="mt-4 text-muted-foreground text-pretty">
              Um produto novo, construído para entregar estratégia de verdade — com transparência
              sobre o que faz e o que não promete.
            </p>
          </Reveal>

          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PROOF.map((node, i) => (
              <Reveal key={node.title} delay={(i % 4) * 70}>
                <div className="flex h-full flex-col gap-3 rounded-2xl border border-border/70 bg-card/50 p-6">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-brand/12 text-brand">
                    <node.icon className="size-5" />
                  </span>
                  <h3 className="font-heading text-base font-semibold">{node.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{node.description}</p>
                </div>
              </Reveal>
            ))}
          </div>

          {/* faixa de confiança */}
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {TRUST.map((node, i) => (
              <Reveal key={node.title} delay={(i % 3) * 80}>
                <div className="flex h-full items-start gap-3.5 rounded-2xl border border-iris/25 bg-iris/[0.05] p-5">
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-iris/12 text-iris">
                    <node.icon className="size-5" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">{node.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{node.description}</p>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ===================== PLANOS ===================== */}
        <section id="planos" className="border-y border-border/60 bg-card/30">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
                Planos
              </Badge>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                Comece grátis. Cresça quando fizer sentido.
              </h2>
              <p className="mt-4 text-muted-foreground text-pretty">
                Todos os planos incluem o estrategista completo. Os tiers diferem em contas,
                formatos e volume. {TRIAL_DURATION_DAYS} dias grátis, sem cartão.
              </p>
              {/* M-109 #escada-de-formatos — o trial libera TODOS os formatos (o
                  motor confirma isso: PLANS.trial.allowedFormats = imagem+carrossel+reel).
                  Deixa explícito pra ninguém achar que a escada vale já no teste. */}
              <p className="mt-2 text-sm text-brand">
                No teste grátis de {TRIAL_DURATION_DAYS} dias você experimenta todos os formatos —
                imagem, carrossel e Reels.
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
                          ? 'border-gradient glow-cyan relative h-full bg-card/90 backdrop-blur lg:-translate-y-4'
                          : 'relative h-full border-border/70 bg-card/50 transition-colors hover:border-brand/30'
                      }
                    >
                      {isPopular && (
                        <>
                          <div
                            aria-hidden
                            className="pointer-events-none absolute -top-12 left-1/2 size-40 -translate-x-1/2 rounded-full bg-brand/20 blur-3xl"
                          />
                          <div className="absolute right-4 top-4">
                            <Badge className="cta-gradient border-0 font-semibold">Mais popular</Badge>
                          </div>
                        </>
                      )}
                      <CardHeader>
                        <CardTitle className="text-xl">{plan.label}</CardTitle>
                        <CardDescription>{planTagline(planKey)}</CardDescription>
                        <div className="mt-3 flex items-baseline gap-1">
                          <span className="font-heading text-4xl font-bold tracking-tight text-foreground">
                            {formatPriceBRL(plan.priceMonthly)}
                          </span>
                          <span className="text-sm text-muted-foreground">/mês</span>
                        </div>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col gap-5">
                        <ul className="flex flex-1 flex-col gap-3 text-sm">
                          {planBullets(planKey).map((b) => {
                            const isLadder = b.startsWith('Tudo do');
                            return (
                              <li
                                key={b}
                                className={
                                  isLadder
                                    ? 'text-xs font-semibold uppercase tracking-wide text-muted-foreground'
                                    : 'flex items-start gap-2.5'
                                }
                              >
                                {!isLadder && <Check className="mt-0.5 size-4 shrink-0 text-brand" />}
                                <span>{b}</span>
                              </li>
                            );
                          })}
                        </ul>
                        <Button
                          render={<Link href="/register" />}
                          size="lg"
                          className={
                            isPopular
                              ? 'cta-gradient shimmer-cta h-11 w-full rounded-xl font-semibold'
                              : 'h-11 w-full rounded-xl'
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
              Reels disponíveis no plano Agency. Sem fidelidade — cancele quando quiser.
            </p>
          </div>
        </section>

        {/* ===================== FAQ ===================== */}
        <section id="faq" className="mx-auto w-full max-w-3xl px-4 py-20 sm:px-6 sm:py-28">
          <Reveal className="text-center">
            <Badge variant="outline" className="eyebrow-dot mb-4 border-border/70 bg-card/40">
              Perguntas frequentes
            </Badge>
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
              O que costumam perguntar antes de começar
            </h2>
          </Reveal>

          <div className="mt-12 divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/70 bg-card/40">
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
        </section>

        {/* ===================== CTA FINAL ===================== */}
        <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
          <Reveal>
            <div className="border-gradient relative overflow-hidden rounded-[2.25rem] bg-card/60 px-6 py-16 text-center sm:px-12 sm:py-24">
              <div
                aria-hidden
                className="animate-aurora pointer-events-none absolute -top-24 left-1/2 size-[34rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle_at_center,color-mix(in_oklch,var(--brand)_55%,transparent),transparent_62%)] opacity-25 blur-2xl"
              />
              <div
                aria-hidden
                className="animate-aurora-slow pointer-events-none absolute bottom-0 right-[8%] size-72 rounded-full bg-[radial-gradient(circle_at_center,color-mix(in_oklch,var(--iris)_60%,transparent),transparent_60%)] opacity-20 blur-3xl"
              />
              <div aria-hidden className="bg-line-grid pointer-events-none absolute inset-0 opacity-[0.3] [mask-image:radial-gradient(70%_70%_at_50%_50%,black,transparent)]" />

              <div className="relative mx-auto max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3 py-1 text-xs font-medium text-brand">
                  <Clock3 className="size-3.5" />
                  Comece pelo briefing — o resto a estratégia conduz
                </span>
                <h2 className="mt-5 font-heading text-3xl font-bold tracking-tight text-balance text-foreground sm:text-4xl md:text-5xl">
                  Transforme sua presença digital em um{' '}
                  <span className="text-gradient-brand">processo estratégico</span>
                </h2>
                <p className="mx-auto mt-4 max-w-xl text-pretty text-muted-foreground">
                  Em poucos minutos a IA entende sua marca e monta o primeiro plano de conteúdo.
                  Você decide o quanto quer automatizar a partir daí. {TRIAL_DURATION_DAYS} dias
                  grátis, sem cartão.
                </p>
                <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Button
                    render={<Link href="/register" />}
                    size="lg"
                    className="cta-gradient cta-breathe shimmer-cta group h-12 w-full rounded-xl px-7 text-base font-semibold shadow-lg shadow-brand/25 sm:w-auto"
                  >
                    Começar grátis agora
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                  </Button>
                  <Button
                    render={<Link href="/login" />}
                    variant="outline"
                    size="lg"
                    className="h-12 w-full rounded-xl border-border bg-transparent px-7 text-base text-foreground hover:bg-card hover:text-foreground sm:w-auto"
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
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-brand to-iris text-brand-foreground">
              <Zap className="size-3.5" strokeWidth={2.5} />
            </span>
            <span className="font-heading font-semibold text-foreground">Postador Automático</span>
          </div>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <a href="#recursos" className="link-underline transition-colors hover:text-foreground">Recursos</a>
            <a href="#como-funciona" className="link-underline transition-colors hover:text-foreground">Como funciona</a>
            <a href="#planos" className="link-underline transition-colors hover:text-foreground">Planos</a>
            <a href="#faq" className="link-underline transition-colors hover:text-foreground">FAQ</a>
            <Link href="/login" className="link-underline transition-colors hover:text-foreground">Entrar</Link>
            {/* W-55 — links legais (exigidos pela Meta e pela LGPD). */}
            <Link href="/privacidade" className="link-underline transition-colors hover:text-foreground">Privacidade</Link>
            <Link href="/termos" className="link-underline transition-colors hover:text-foreground">Termos</Link>
          </nav>
          <p className="text-center text-xs sm:text-right">
            &copy; {year} Postador Automático.
            {/* D1 (M-108) — só lista as redes com publicação oficial ('ready'). */}
            <br className="sm:hidden" /> Publica em {REDES_PUBLICA.join(', ')}.
          </p>
        </div>
      </footer>
      </MotionProvider>
    </div>
  );
}
