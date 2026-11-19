import { getSessionCached } from '@/lib/session';
import { db } from '@/lib/db';
import { publications, publicationTargets, linkClicks } from '@/db/schema';
import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  INSIGHTS_PERIODS,
  PERIOD_LABEL,
  delta,
  formatDelta,
  parsePeriod,
  periodBounds,
  splitWindows,
  type InsightsPeriod,
} from '@/lib/insights-window';

// ============================================================
// /insights (v3.0 Fase 3/4) — "O que está funcionando"
// Server Component: agrega a performance das publicações publicadas do
// usuário (engajamento por pilar e por formato) e o funil de conversão
// (cliques nos links rastreáveis). Read-only — os dados são alimentados
// pelas tasks collect-insights (métricas) e pelo redirecionador /r/<code>.
// ============================================================

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
  // M-108 #C4 — 'text' = post de texto puro nativo do Threads. Rotulado com a
  // rede porque aqui, na tabela "Por formato", o cliente compara formatos e
  // precisa saber que este é exclusivo do Threads.
  text: 'Texto (Threads)',
};

const STAGE_LABEL: Record<string, string> = {
  topo: 'Topo',
  meio: 'Meio',
  fundo: 'Fundo',
};

type Row = {
  id: string;
  format: string;
  pillar: string | null;
  funnelStage: string | null;
  caption: string | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  engagementRate: number | null;
  metricsCollectedAt: Date | null;
  // M-108 #C5 — id da mídia do Instagram na publicação (o collect-insights lê o
  // IG por esse id). M-110: já NÃO é o único sinal de "coletável" — posts só do
  // Threads têm o id no publication_targets, não aqui (ver hasThreadsMetricTarget).
  platformMediaId: string | null;
  // W-61 — data de publicação: define em qual janela (atual/anterior) o post cai.
  publishedAt: Date | null;
};

function interactions(r: Row): number {
  return (r.likes ?? 0) + (r.comments ?? 0) + (r.saves ?? 0) + (r.shares ?? 0);
}

// W-61 — engajamento médio e alcance total de um conjunto (usado no período
// atual e no anterior, para a variação dos cards de topo).
function summarize(rows: Row[]): {
  withMetrics: Row[];
  avgRate: number | null;
  totalReach: number;
} {
  const withMetrics = rows.filter((r) => r.metricsCollectedAt != null);
  const rates = withMetrics.map(rateOf).filter((x): x is number => x != null);
  return {
    withMetrics,
    avgRate: rates.length ? rates.reduce((s, x) => s + x, 0) / rates.length : null,
    totalReach: withMetrics.reduce((s, r) => s + (r.reach ?? 0), 0),
  };
}

function rateOf(r: Row): number | null {
  if (r.engagementRate != null) return r.engagementRate;
  const inter = interactions(r);
  if (r.reach && r.reach > 0) return inter / r.reach;
  return null;
}

function pct(rate: number | null): string {
  if (rate == null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

function num(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString('pt-BR');
}

// P2 (frescor de métricas) — "há X" simples, em pt-BR. Torna concreto QUANDO os
// números foram coletados: reach=0 recém-coletado (sem alcance de verdade) é
// diferente de reach=0 porque a coleta ainda nem rodou. Sem lib externa.
function relativeSince(date: Date | null | undefined): string | null {
  if (!date) return null;
  const diffMs = Date.now() - new Date(date).getTime();
  if (diffMs < 0) return 'agora';
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  const months = Math.floor(d / 30);
  return `há ${months} ${months === 1 ? 'mês' : 'meses'}`;
}

type Segment = {
  key: string;
  posts: number;
  avgRate: number | null;
  totalReach: number;
  totalInteractions: number;
};

function aggregate(rows: Row[], keyOf: (r: Row) => string | null): Segment[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (!k) continue;
    const arr = groups.get(k) ?? [];
    arr.push(r);
    groups.set(k, arr);
  }
  const out: Segment[] = [];
  for (const [key, arr] of groups) {
    const rates = arr.map(rateOf).filter((x): x is number => x != null);
    out.push({
      key,
      posts: arr.length,
      avgRate: rates.length ? rates.reduce((s, x) => s + x, 0) / rates.length : null,
      totalReach: arr.reduce((s, r) => s + (r.reach ?? 0), 0),
      totalInteractions: arr.reduce((s, r) => s + interactions(r), 0),
    });
  }
  out.sort((a, b) => (b.avgRate ?? -1) - (a.avgRate ?? -1));
  return out;
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  const session = (await getSessionCached())!;
  const userId = session.user.id;

  // W-61 — janela temporal (?p=7|30|90|all, padrão 30). A query traz desde o
  // início do período ANTERIOR (2× a janela) para calcular a variação.
  const period = parsePeriod((await searchParams).p);
  const now = new Date();
  const { since, prevSince } = periodBounds(period, now);

  const fetched: Row[] = await db
    .select({
      id: publications.id,
      format: publications.format,
      pillar: publications.pillar,
      funnelStage: publications.funnelStage,
      caption: publications.caption,
      reach: publications.reach,
      likes: publications.likes,
      comments: publications.comments,
      saves: publications.saves,
      shares: publications.shares,
      engagementRate: publications.engagementRate,
      metricsCollectedAt: publications.metricsCollectedAt,
      // M-108 #C5 — necessário para separar "coleta ainda vai rodar" (tem
      // platformMediaId) de "nunca terá métricas" (sem id, ex.: texto do Threads).
      platformMediaId: publications.platformMediaId,
      publishedAt: publications.publishedAt,
    })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        eq(publications.status, 'published'),
        prevSince ? gte(publications.publishedAt, prevSince) : undefined,
      ),
    );
  // W-61 — `rows` é o período ATUAL (tudo abaixo segue igual); `prevRows` só
  // alimenta as variações dos cards de topo.
  const { current: rows, previous: prevRows } = splitWindows(fetched, period, now);

  // M-110 #threads-metrics — quais publicações têm um alvo THREADS publicado com
  // media id (portanto COLETÁVEL: o collect-insights busca /insights do Threads
  // por esse id). Usado para contar "coleta pendente" também no Threads — antes
  // (M-108) o Threads era considerado "não suportado" e ficava fora da conta.
  const pubIds = rows.map((r) => r.id);
  const threadsTargetRows =
    pubIds.length === 0
      ? []
      : await db
          .select({ publicationId: publicationTargets.publicationId })
          .from(publicationTargets)
          .where(
            and(
              inArray(publicationTargets.publicationId, pubIds),
              eq(publicationTargets.platform, 'threads'),
              eq(publicationTargets.status, 'published'),
              isNotNull(publicationTargets.platformMediaId),
            ),
          );
  const collectableThreads = new Set(
    threadsTargetRows.map((t) => t.publicationId),
  );

  // Cliques por publicação (funil de conversão — Fase 4). W-61 — mesma janela
  // do período atual (cliques feitos desde `since`).
  const clickRows = await db
    .select({
      publicationId: linkClicks.publicationId,
      count: sql<number>`count(*)::int`,
    })
    .from(linkClicks)
    .where(
      and(
        eq(linkClicks.userId, userId),
        since ? gte(linkClicks.createdAt, since) : undefined,
      ),
    )
    .groupBy(linkClicks.publicationId);

  const clicksByPub = new Map<string, number>();
  let totalClicks = 0;
  for (const c of clickRows) {
    totalClicks += c.count;
    if (c.publicationId) clicksByPub.set(c.publicationId, c.count);
  }

  const { withMetrics, avgRate, totalReach } = summarize(rows);
  // W-61 — período anterior, para os badges de variação ("all" não compara).
  const prev = summarize(prevRows);
  const compare = period !== 'all';
  const postsDelta = compare ? delta(rows.length, prevRows.length) : null;
  const reachDelta = compare ? delta(totalReach, prev.totalReach) : null;
  const rateDelta = compare ? delta(avgRate, prev.avgRate) : null;

  // P2 — coleta mais recente entre as publicações com métricas: alimenta o selo
  // "Métricas coletadas há X" no topo. Quantos posts ainda aguardam coleta
  // (publicados mas metricsCollectedAt null) — pra ser honesto sobre o que falta.
  const lastCollectedAt = withMetrics.reduce<Date | null>((latest, r) => {
    if (!r.metricsCollectedAt) return latest;
    if (!latest || r.metricsCollectedAt.getTime() > latest.getTime()) {
      return r.metricsCollectedAt;
    }
    return latest;
  }, null);
  // M-110 — "coleta pendente" agora conta posts COLETÁVEIS de QUALQUER rede,
  // ainda sem coleta: tem id do Instagram (platformMediaId) OU um alvo Threads
  // publicado com media id (collectableThreads). Antes (M-108) o Threads ficava
  // de fora — agora o collect-insights lê /insights do Threads, então esses posts
  // realmente vão receber métricas e podem entrar na conta honestamente.
  const isCollectable = (r: Row): boolean =>
    r.platformMediaId != null || collectableThreads.has(r.id);
  const pendingCollection = rows.filter(
    (r) => isCollectable(r) && r.metricsCollectedAt == null,
  ).length;
  // Posts que NÃO são coletáveis (sem id do IG e sem alvo Threads com media id):
  // ex.: rede sem coleta de insights implementada. Sem promessa falsa — o número
  // só aparece se realmente existir algo nessa situação.
  const noMediaIdCount = rows.filter((r) => !isCollectable(r)).length;
  // M-110 — posts do Threads COLETÁVEIS mas ainda sem métricas. Serve para o
  // aviso de RECONEXÃO: a coleta do Threads exige o escopo threads_manage_insights
  // (adicionado no OAuth em M-110); contas conectadas ANTES disso precisam
  // reconectar para liberar as métricas. Só mostramos o aviso quando HÁ posts
  // nessa situação (honesto: se já vierem métricas, o escopo está OK e o aviso
  // some sozinho na próxima coleta).
  const pendingThreadsCount = rows.filter(
    (r) => collectableThreads.has(r.id) && r.metricsCollectedAt == null,
  ).length;
  const lastCollectedLabel = relativeSince(lastCollectedAt);

  const byPillar = aggregate(withMetrics, (r) => r.pillar);
  const byFormat = aggregate(withMetrics, (r) => r.format);

  // Funil de conversão (v4.0 Sprint 3): posts → alcance → cliques → CTR por
  // etapa. Usa TODAS as publicadas (cliques existem mesmo sem métricas).
  const funnel = (['topo', 'meio', 'fundo'] as const).map((stage) => {
    const segRows = rows.filter((r) => r.funnelStage === stage);
    const reach = segRows.reduce((s, r) => s + (r.reach ?? 0), 0);
    const clicks = segRows.reduce((s, r) => s + (clicksByPub.get(r.id) ?? 0), 0);
    return {
      stage,
      posts: segRows.length,
      reach,
      clicks,
      ctr: reach > 0 ? clicks / reach : null,
    };
  });
  const hasFunnelData = funnel.some((f) => f.posts > 0);

  const topPosts = [...withMetrics]
    .filter((r) => rateOf(r) != null)
    .sort((a, b) => (rateOf(b) ?? 0) - (rateOf(a) ?? 0))
    .slice(0, 5);

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Crescimento</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Desempenho</h1>
        <p className="text-sm text-muted-foreground">
          O que está funcionando: engajamento por pilar e formato, e o funil de
          conversão dos seus links. O estrategista usa esses sinais para
          priorizar os pilares que mais engajam.
        </p>
      </div>

      <PeriodSelector current={period} />

      {rows.length === 0 ? (
        <div className="flex flex-col items-center py-16">
          <BarChart3 className="size-12 text-muted-foreground" />
          <h3 className="mt-4 text-center text-lg font-bold">
            {period === 'all' ? 'Sem dados ainda' : 'Nada publicado neste período'}
          </h3>
          <p className="mt-2 max-w-sm text-center text-sm text-muted-foreground">
            {period === 'all'
              ? 'Quando suas publicações forem ao ar e as métricas forem coletadas, o desempenho aparecerá aqui.'
              : 'Escolha um período maior acima para ver publicações mais antigas.'}
          </p>
        </div>
      ) : (
        <>
          {/* Cards de topo */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Posts publicados"
              value={num(rows.length)}
              delta={postsDelta}
            />
            <StatCard
              label="Engajamento médio"
              value={pct(avgRate)}
              delta={rateDelta}
              // M-110 — o engajamento agora vem do Instagram E do Threads (o
              // collect-insights lê /insights das duas redes); posts sem métricas
              // ainda ficam de fora dessa média.
              hint={
                withMetrics.length === 0
                  ? 'Métricas do Instagram e Threads ainda não coletadas'
                  : `${withMetrics.length} com métricas · Instagram e Threads`
              }
            />
            <StatCard label="Alcance total" value={num(totalReach)} delta={reachDelta} />
            <StatCard label="Cliques no link" value={num(totalClicks)} />
          </div>

          {/* P2 (frescor) — deixa explícito QUANDO os números foram coletados e
              quantos posts ainda aguardam coleta. Sem isto, "alcance 0" é
              ambíguo (sem alcance de verdade vs. coleta ainda não rodou). */}
          {(lastCollectedLabel || pendingCollection > 0) && (
            <p className="text-xs text-muted-foreground">
              {lastCollectedLabel && (
                <>Métricas coletadas {lastCollectedLabel}.</>
              )}
              {pendingCollection > 0 && (
                <>
                  {' '}
                  {pendingCollection} post{pendingCollection === 1 ? '' : 's'} com
                  coleta pendente.
                </>
              )}
            </p>
          )}

          {/* M-110 — a coleta de métricas do Threads AGORA é suportada (obsoletou
              a nota "não suportada" do M-108). O aviso que resta é de RECONEXÃO:
              a coleta exige o escopo threads_manage_insights, adicionado ao OAuth
              nesta versão; quem conectou o Threads ANTES precisa reconectar para
              liberar as métricas. Honesto e acionável — só aparece enquanto há
              posts coletáveis do Threads ainda sem métricas (após a coleta rodar
              com o escopo certo, o aviso some sozinho). */}
          {pendingThreadsCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {pendingThreadsCount} post{pendingThreadsCount === 1 ? '' : 's'} do
              Threads aguardando métricas. Se elas não aparecerem após algumas
              horas,{' '}
              <a href="/settings" className="underline hover:text-foreground">
                reconecte o Threads
              </a>{' '}
              para liberar a coleta (é preciso conceder a permissão de métricas).
            </p>
          )}
          {/* Redes sem coleta de insights implementada (nem IG, nem Threads
              coletável). Sem promessa falsa: só aparece se realmente existir. */}
          {noMediaIdCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {noMediaIdCount} post{noMediaIdCount === 1 ? '' : 's'} sem coleta de
              métricas disponível.
            </p>
          )}

          {withMetrics.length === 0 && (
            <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
              As métricas são coletadas automaticamente algumas horas após a
              publicação. Volte em breve para ver o engajamento por pilar.
            </div>
          )}

          {/* Por pilar */}
          {byPillar.length > 0 && (
            <SegmentTable
              title="Por pilar de conteúdo"
              description="Pilares ordenados pelo engajamento médio. Os melhores são priorizados na geração."
              labelHeader="Pilar"
              segments={byPillar}
              renderLabel={(k) => k}
            />
          )}

          {/* Por formato */}
          {byFormat.length > 0 && (
            <SegmentTable
              title="Por formato"
              description="Qual formato gera mais engajamento para a sua audiência."
              labelHeader="Formato"
              segments={byFormat}
              renderLabel={(k) => FORMAT_LABEL[k] ?? k}
            />
          )}

          {/* Funil de conversão (v4.0 Sprint 3) */}
          {hasFunnelData && (
            <div className="overflow-hidden rounded-lg border bg-card">
              <div className="border-b bg-muted/40 px-4 py-3">
                <h2 className="text-base font-semibold">Funil de conversão</h2>
                <p className="text-xs text-muted-foreground">
                  Da audiência (topo) à oferta (fundo): alcance, cliques no seu
                  link e taxa de clique por etapa.
                </p>
              </div>
              <div className="grid gap-3 p-4 sm:grid-cols-3">
                {funnel.map((f, i) => (
                  <div
                    key={f.stage}
                    className="relative rounded-lg border bg-muted/20 p-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {STAGE_LABEL[f.stage]}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {num(f.posts)} post{f.posts === 1 ? '' : 's'}
                      </Badge>
                    </div>
                    <p className="mt-2 text-2xl font-bold">{num(f.clicks)}</p>
                    <p className="text-xs text-muted-foreground">
                      cliques · alcance {num(f.reach)}
                    </p>
                    <p className="mt-1 text-xs font-medium">
                      CTR {f.ctr != null ? `${(f.ctr * 100).toFixed(2)}%` : '—'}
                    </p>
                    {i < 2 && (
                      <span className="absolute -right-2.5 top-1/2 hidden -translate-y-1/2 text-muted-foreground sm:block">
                        →
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top posts — W-27: overflow-x-auto pra mobile; colunas secundárias
              (Pilar, Etapa, Coletado) ocultas em telas < sm. */}
          {topPosts.length > 0 && (
            <div className="overflow-hidden rounded-lg border bg-card">
              <div className="border-b bg-muted/40 px-4 py-3">
                <h2 className="text-base font-semibold">Top publicações</h2>
                <p className="text-xs text-muted-foreground">
                  As 5 de maior engajamento.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Publicação</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Pilar</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Etapa</th>
                      <th className="px-4 py-2 text-right font-medium">Alcance</th>
                      <th className="px-4 py-2 text-right font-medium">Eng.</th>
                      <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Cliques</th>
                      {/* P2 — quando cada post teve as métricas coletadas. */}
                      <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Coletado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topPosts.map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="max-w-[140px] truncate px-4 py-3 sm:max-w-[240px]">
                          {r.caption?.split('\n')[0] || FORMAT_LABEL[r.format] || r.format}
                        </td>
                        <td className="hidden px-4 py-3 sm:table-cell">{r.pillar ?? '—'}</td>
                        <td className="hidden px-4 py-3 sm:table-cell">
                          {r.funnelStage ? STAGE_LABEL[r.funnelStage] ?? r.funnelStage : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">{num(r.reach)}</td>
                        <td className="px-4 py-3 text-right font-medium">{pct(rateOf(r))}</td>
                        <td className="hidden px-4 py-3 text-right sm:table-cell">{num(clicksByPub.get(r.id) ?? 0)}</td>
                        {/* P2 — coleta pendente (null) em vez de zero enganoso. */}
                        <td className="hidden px-4 py-3 text-right text-xs text-muted-foreground sm:table-cell">
                          {relativeSince(r.metricsCollectedAt) ?? 'coleta pendente'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  delta: d,
}: {
  label: string;
  value: string;
  hint?: string;
  // W-61 — variação vs. período anterior; null = sem base (badge omitido).
  delta?: number | null;
}) {
  const deltaLabel = formatDelta(d ?? null);
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <p className="text-3xl font-bold">{value}</p>
        {deltaLabel && (
          <Badge
            variant={d != null && d < 0 ? 'destructive' : 'secondary'}
            className="text-[10px]"
            title="Variação em relação ao período anterior"
          >
            {deltaLabel}
          </Badge>
        )}
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

// W-61 — seletor de período por links (?p=), sem JS no cliente.
function PeriodSelector({ current }: { current: InsightsPeriod }) {
  return (
    <nav aria-label="Período" className="flex flex-wrap items-center gap-2 text-sm">
      {INSIGHTS_PERIODS.map((p) => (
        <Link
          key={p}
          href={`/insights?p=${p}`}
          aria-current={p === current ? 'page' : undefined}
          className={
            p === current
              ? 'rounded-full border border-primary bg-primary px-3 py-1 font-medium text-primary-foreground'
              : 'rounded-full border px-3 py-1 text-muted-foreground hover:bg-muted hover:text-foreground'
          }
        >
          {PERIOD_LABEL[p]}
        </Link>
      ))}
      {current !== 'all' && (
        <span className="text-xs text-muted-foreground">
          Variação em relação aos {PERIOD_LABEL[current]} anteriores.
        </span>
      )}
    </nav>
  );
}

function SegmentTable({
  title,
  description,
  labelHeader,
  segments,
  renderLabel,
}: {
  title: string;
  description: string;
  labelHeader: string;
  segments: Segment[];
  renderLabel: (key: string) => string;
}) {
  const maxRate = Math.max(...segments.map((s) => s.avgRate ?? 0), 0.0001);
  return (
    // W-27 — overflow-x-auto para tabelas em mobile (390px).
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="border-b bg-muted/40 px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[400px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-medium">{labelHeader}</th>
              <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Posts</th>
              <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Alcance</th>
              <th className="px-4 py-2 font-medium">Engajamento médio</th>
            </tr>
          </thead>
          <tbody>
            {segments.map((seg) => (
              <tr key={seg.key} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium">{renderLabel(seg.key)}</td>
                <td className="hidden px-4 py-3 text-right sm:table-cell">{num(seg.posts)}</td>
                <td className="hidden px-4 py-3 text-right sm:table-cell">{num(seg.totalReach)}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${((seg.avgRate ?? 0) / maxRate) * 100}%` }}
                      />
                    </div>
                    <span className="w-14 text-right font-medium">{pct(seg.avgRate)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
