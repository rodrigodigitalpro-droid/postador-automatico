import Link from 'next/link';
import { headers } from 'next/headers';
import { History as HistoryIcon, ExternalLink } from 'lucide-react';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts, publicationTargets } from '@/db/schema';
import { and, eq, desc, gte, lt, sql, inArray } from 'drizzle-orm';
import { Badge } from '@/components/ui/badge';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from '@/components/ui/tooltip';
import type { PublicationStatus } from '@/db/schema';

// P1.9 — acima disto, o motivo de falha é longo demais pra caber na célula:
// trunca e revela o texto completo num tooltip (hover/foco).
const REASON_TRUNCATE_AT = 60;

// ============================================================
// /history (Fase 12 — HIST-01 / HIST-02)
// Server Component: lista as publicações do usuário com data,
// formato, rede social, status (badge colorido), ordenado por data desc.
// Topo com métricas do mês: total publicado e taxa de sucesso.
//
// AUD-F9 — PAGINAÇÃO: a página carregava TODAS as publicações do usuário (custo
// linear no histórico → lenta e cara com o tempo). Agora pagina de PAGE_SIZE em
// PAGE_SIZE via ?page=N (offset), ordenando por created_at desc no BANCO (índice
// publications_user_id_idx). As MÉTRICAS do topo continuam sobre o mês INTEIRO
// (queries agregadas COUNT separadas — não dependem da página atual).
// ============================================================

/** AUD-F9 — publicações por página. */
const PAGE_SIZE = 50;

const STATUS_LABEL: Record<PublicationStatus, string> = {
  draft: 'Rascunho',
  pending: 'Pendente',
  approved: 'Aprovado',
  publishing: 'Publicando...',
  published: 'Publicado',
  failed: 'Falhou',
  regenerating: 'Gerando...',
};

// Verde=published, vermelho=failed, amarelo=pending/draft (e demais).
const STATUS_VARIANT: Record<PublicationStatus, 'secondary' | 'default' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  pending: 'secondary',
  approved: 'default',
  publishing: 'default',
  published: 'default',
  failed: 'destructive',
  regenerating: 'secondary',
};

// Classes de cor por status (mapeamento explícito de cores pedido na spec).
const STATUS_CLASS: Record<PublicationStatus, string> = {
  draft: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  pending: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  approved: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
  publishing: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  published: 'bg-green-500/15 text-green-700 dark:text-green-400',
  failed: 'bg-red-500/15 text-red-700 dark:text-red-400',
  regenerating: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
};

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
  // M-108 #C4 — 'text' = post de texto puro nativo do Threads (produce-media
  // emite format:"text"). Sem esta entrada, o histórico exibia o slug cru "text".
  text: 'Texto',
};

function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Data relevante para exibição e ordenação: published > scheduled > created. */
function effectiveDate(pub: { publishedAt: Date | null; scheduledFor: Date | null; createdAt: Date }): Date {
  return pub.publishedAt ?? pub.scheduledFor ?? pub.createdAt;
}

// M-108 #C1 — parse defensivo do JSON-text de redes-alvo. Coluna nullable:
// null/inválido cai no default histórico ['instagram'] (compat. retroativa, o
// mesmo default do motor). Nunca lança — JSON corrompido não pode quebrar a página.
function parseTargetPlatforms(raw: string | null | undefined): string[] {
  if (!raw) return ['instagram'];
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v) && v.length > 0) {
      return v.filter((x): x is string => typeof x === 'string');
    }
    return ['instagram'];
  } catch {
    return ['instagram'];
  }
}

// M-108 #C3 — 1ª mídia do carrossel (mediaUrls é JSON array de strings). Parse
// defensivo: null/inválido/vazio → null (cai pro mediaUrl único na thumbnail).
function firstMediaUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
    return null;
  } catch {
    return null;
  }
}

// M-108 #C3 — URL da thumbnail: capa do reel > 1ª mídia (carrossel; o
// follow-slide já vem DENTRO de mediaUrls, sem tratamento especial) > mídia
// única. Retorna null quando não há nenhuma (ex.: texto puro do Threads).
function thumbnailUrl(pub: {
  coverUrl: string | null;
  mediaUrls: string | null;
  mediaUrl: string | null;
}): string | null {
  return pub.coverUrl ?? firstMediaUrl(pub.mediaUrls) ?? pub.mediaUrl ?? null;
}

// M-108 #C3 / M-110 #permalink — link externo do post publicado.
// PRIORIDADE:
//   1) permalink coletado (IG e Threads devolvem o link real no collect-insights)
//      → link CONFIÁVEL para qualquer rede, inclusive texto puro do Threads.
//   2) YouTube: o platformMediaId É o videoId → derivável direto pro /shorts.
// HONESTIDADE/robustez: NUNCA montamos URL do Instagram a partir do
// platformMediaId (id numérico ≠ shortcode → 404). Sem permalink e sem YouTube
// → null (sem link, em vez de um link quebrado).
function externalPostUrl(pub: {
  permalink: string | null;
  platformMediaId: string | null;
  targetPlatforms: string[];
}): string | null {
  // Guarda de protocolo: o permalink vem da API da Meta/Threads (confiável),
  // mas href é superfície de XSS — só http(s) passa (review M-110).
  if (pub.permalink) {
    try {
      const u = new URL(pub.permalink);
      if (u.protocol === 'https:' || u.protocol === 'http:') return pub.permalink;
    } catch {
      // URL inválida gravada → sem link (nunca href cru)
    }
  }
  if (pub.platformMediaId && pub.targetPlatforms.includes('youtube')) {
    return `https://www.youtube.com/shorts/${pub.platformMediaId}`;
  }
  return null;
}

export default async function HistoryPage({
  searchParams,
}: {
  // AUD-F9 — Next 15: searchParams é assíncrono. ?page=N (base 0) controla a fatia.
  searchParams: Promise<{ page?: string }>;
}) {
  // Layout já valida sessão; relê para obter userId de forma autoritativa.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  // AUD-F9 — página atual (>=0, tolerante a lixo no query string).
  const params = await searchParams;
  const parsedPage = Number.parseInt(params.page ?? '0', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 0;

  // AUD-F9 — página de publicações do usuário + plataforma (join), ordenada por
  // created_at desc no BANCO. Buscamos PAGE_SIZE+1 pra saber se HÁ próxima página
  // sem um COUNT extra (o registro a mais é descartado da renderização).
  const pageRows = await db
    .select({
      id: publications.id,
      format: publications.format,
      status: publications.status,
      publishedAt: publications.publishedAt,
      scheduledFor: publications.scheduledFor,
      createdAt: publications.createdAt,
      failureReason: publications.failureReason,
      // M-108 #C1 — a INTENÇÃO de redes do post (JSON array; null = ['instagram']).
      targetPlatforms: publications.targetPlatforms,
      // M-108 #C3 — thumbnail: capa do reel > 1ª mídia (carrossel) > mídia única.
      coverUrl: publications.coverUrl,
      mediaUrls: publications.mediaUrls,
      mediaUrl: publications.mediaUrl,
      // M-108 #C3 — para YouTube publicado, este id é o videoId (linka p/ Shorts).
      platformMediaId: publications.platformMediaId,
      // M-110 #permalink — link real do post (IG/Threads), coletado no insights.
      permalink: publications.permalink,
      platform: socialAccounts.platform,
      platformUsername: socialAccounts.platformUsername,
    })
    .from(publications)
    .leftJoin(socialAccounts, eq(publications.socialAccountId, socialAccounts.id))
    .where(eq(publications.userId, userId))
    .orderBy(desc(publications.createdAt))
    .limit(PAGE_SIZE + 1)
    .offset(page * PAGE_SIZE);

  const hasNextPage = pageRows.length > PAGE_SIZE;
  const rows = hasNextPage ? pageRows.slice(0, PAGE_SIZE) : pageRows;

  // Ordenação DENTRO da página por data efetiva desc (em memória — a data efetiva
  // published>scheduled>created é derivada e pode divergir de created_at).
  const sorted = rows
    .map((r) => ({ ...r, date: effectiveDate(r) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());

  // ---- M-108 #C2: resultado POR REDE das publicações desta página ----
  // O status geral (publications.status) não conta a história completa de um
  // post multi-rede: pode ser 'published' e ter uma rede que FALHOU. O resultado
  // real por rede vive em publication_targets. Agregamos só os ids da página
  // (inArray) — mesmo padrão do dashboard/page.tsx — pra marcar 'Parcial' e
  // listar o motivo por plataforma. Sem publicações → sem query (inArray vazio).
  const pageIds = rows.map((r) => r.id);
  const targetRows =
    pageIds.length === 0
      ? []
      : await db
          .select({
            publicationId: publicationTargets.publicationId,
            platform: publicationTargets.platform,
            status: publicationTargets.status,
            failureReason: publicationTargets.failureReason,
          })
          .from(publicationTargets)
          .where(inArray(publicationTargets.publicationId, pageIds));

  const targetsByPublication: Record<
    string,
    { platform: string; status: string; failureReason: string | null }[]
  > = {};
  for (const t of targetRows) {
    (targetsByPublication[t.publicationId] ??= []).push({
      platform: t.platform,
      status: t.status,
      failureReason: t.failureReason,
    });
  }

  // ---- HIST-02: métricas do mês corrente ----
  // AUD-F9 — agora agregadas no BANCO (COUNT) sobre o mês inteiro, não sobre a
  // página carregada — assim as métricas continuam corretas com a paginação.
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  // Publicados no mês: status='published' E published_at no mês.
  const [publishedRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        eq(publications.status, 'published'),
        gte(publications.publishedAt, monthStart),
        lt(publications.publishedAt, monthEnd),
      ),
    );
  const publishedThisMonth = publishedRow?.n ?? 0;

  // Falhas no mês: status='failed' E COALESCE(published_at, scheduled_for,
  // created_at) no mês — espelha a data efetiva usada na versão em memória.
  const failedEffective = sql`coalesce(${publications.publishedAt}, ${publications.scheduledFor}, ${publications.createdAt})`;
  const [failedRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(
      and(
        eq(publications.userId, userId),
        eq(publications.status, 'failed'),
        gte(failedEffective, monthStart),
        lt(failedEffective, monthEnd),
      ),
    );
  const failedThisMonth = failedRow?.n ?? 0;

  const denominator = publishedThisMonth + failedThisMonth;
  const successRate = denominator === 0 ? null : Math.round((publishedThisMonth / denominator) * 100);

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">Crescimento</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Histórico</h1>
        <p className="text-sm text-muted-foreground">
          Todas as suas publicações: publicadas, falhas e agendadas.
        </p>
      </div>

      {/* ---- HIST-02: cards de métricas ---- */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground">Publicado neste mês</p>
          <p className="mt-1 text-3xl font-bold">{publishedThisMonth}</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground">Taxa de sucesso (mês)</p>
          <p className="mt-1 text-3xl font-bold">
            {successRate === null ? '—' : `${successRate}%`}
          </p>
          {successRate === null && (
            <p className="text-xs text-muted-foreground mt-1">
              Sem publicações concluídas neste mês ainda.
            </p>
          )}
        </div>
      </div>

      {/* ---- HIST-01: lista ---- */}
      {sorted.length === 0 ? (
        <div className="flex flex-col items-center py-16">
          <HistoryIcon className="size-12 text-muted-foreground" />
          <h3 className="text-lg font-bold text-center mt-4">
            {/* AUD-F9 — página > 0 vazia = passou do fim (não é histórico vazio). */}
            {page > 0 ? 'Nada mais para mostrar' : 'Nenhuma publicação ainda'}
          </h3>
          <p className="text-sm text-muted-foreground text-center mt-2 max-w-sm">
            {page > 0
              ? 'Você chegou ao fim do histórico.'
              : 'Quando seu conteúdo for publicado ou agendado, ele aparecerá aqui.'}
          </p>
          {page > 0 && (
            <Link
              href={`/history?page=${page - 1}`}
              className="mt-4 inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
            >
              ← Página anterior
            </Link>
          )}
        </div>
      ) : (
        /* W-27 — overflow-x-auto para tabela do histórico não estourar em 390px.
            Colunas Formato e Motivo ocultas em mobile (menos críticas). */
        <TooltipProvider>
        <div className="rounded-lg border bg-card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                {/* M-108 #C3 — miniatura da mídia do post (capa/1ª imagem). */}
                <th className="px-4 py-2 font-medium">Post</th>
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="hidden px-4 py-2 font-medium sm:table-cell">Formato</th>
                {/* M-108 #C1 — as REDES do post (chips), não mais só a conta-base. */}
                <th className="px-4 py-2 font-medium">Redes</th>
                <th className="px-4 py-2 font-medium">Status</th>
                {/* P1.9 — coluna Motivo: por que uma publicação falhou. */}
                <th className="hidden px-4 py-2 font-medium sm:table-cell">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((pub) => {
                const status = pub.status as PublicationStatus;

                // M-108 #C1 — redes-alvo do post (chips). Parse defensivo com
                // fallback ['instagram'] pra linhas legadas (targetPlatforms null).
                const targetPlatforms = parseTargetPlatforms(pub.targetPlatforms);

                // M-108 #C2 — resultado POR REDE (publication_targets). Só posts
                // multi-rede geram linhas aqui; 'skipped' é decisão deliberada
                // (rede não recebeu o post de propósito), não falha — tratado à
                // parte pra não virar "Parcial".
                const targets = targetsByPublication[pub.id] ?? [];
                const failedTargets = targets.filter((t) => t.status === 'failed');
                const skippedTargets = targets.filter((t) => t.status === 'skipped');
                // 'Parcial' só quando o post publicou no geral MAS uma rede falhou.
                const isPartial = status === 'published' && failedTargets.length > 0;

                // M-108 #C3 / M-110 — miniatura + link externo (permalink real
                // do IG/Threads quando coletado; YouTube derivável; ver helper).
                const thumb = thumbnailUrl(pub);
                const postUrl =
                  status === 'published'
                    ? externalPostUrl({
                        permalink: pub.permalink,
                        platformMediaId: pub.platformMediaId,
                        targetPlatforms,
                      })
                    : null;

                // P1.9 — motivo da FALHA TOTAL (status='failed'): failureReason.
                const reason =
                  status === 'failed' ? pub.failureReason?.trim() || null : null;
                const isLong = reason ? reason.length > REASON_TRUNCATE_AT : false;

                // M-108 #C2 — motivos por rede da FALHA PARCIAL, prefixados pela
                // plataforma ('Threads: <motivo>') pra o cliente saber qual saiu.
                const partialReasons = isPartial
                  ? failedTargets.map((t) => {
                      const label = PLATFORM_LABEL[t.platform as Platform] ?? t.platform;
                      const why = t.failureReason?.trim() || 'motivo não informado';
                      return `${label}: ${why}`;
                    })
                  : [];

                return (
                  <tr key={pub.id} className="border-b last:border-0">
                    {/* M-108 #C3 / M-110 — miniatura ~40px + "abrir post".
                        NUNCA montamos link do Instagram a partir do
                        platformMediaId (id ≠ shortcode → 404): o link vem do
                        permalink coletado (IG/Threads) ou é derivado do YouTube
                        (ver externalPostUrl). Com mídia: a thumbnail vira o link.
                        SEM mídia mas COM link (ex.: texto puro do Threads com
                        permalink coletado): placeholder clicável com ícone. Sem
                        nada: placeholder discreto. */}
                    <td className="px-4 py-3">
                      {thumb ? (
                        postUrl ? (
                          <a
                            href={postUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block"
                            title="Abrir post"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={thumb}
                              alt=""
                              className="size-10 rounded object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                          </a>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt=""
                            className="size-10 rounded object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                        )
                      ) : postUrl ? (
                        <a
                          href={postUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex size-10 items-center justify-center rounded bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                          title="Abrir post"
                        >
                          <ExternalLink className="size-4" />
                        </a>
                      ) : (
                        <div className="size-10 rounded bg-muted" aria-hidden />
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(pub.date)}</td>
                    <td className="hidden px-4 py-3 sm:table-cell">{FORMAT_LABEL[pub.format] ?? pub.format}</td>
                    {/* M-108 #C1 — chips por rede (a INTENÇÃO do post). A conta-base
                        (username) vira texto secundário + tooltip, não some. */}
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1">
                        {targetPlatforms.map((p) => (
                          <Badge key={p} variant="secondary" className="text-[10px]">
                            {PLATFORM_LABEL[p as Platform] ?? p}
                          </Badge>
                        ))}
                      </div>
                      {(pub.platformUsername ?? pub.platform) && (
                        <Tooltip>
                          <TooltipTrigger>
                            <span className="mt-1 block max-w-[140px] cursor-help truncate text-[11px] text-muted-foreground">
                              {pub.platformUsername ?? pub.platform}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className="text-left">
                            Conta conectada: {pub.platformUsername ?? pub.platform}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={STATUS_VARIANT[status] ?? 'secondary'} className={STATUS_CLASS[status]}>
                          {STATUS_LABEL[status] ?? status}
                        </Badge>
                        {/* M-108 #C2 — 'Parcial': publicou no geral, mas alguma
                            rede falhou. Cor de alerta (âmbar), não vermelho —
                            não é falha total. */}
                        {isPartial && (
                          <Badge
                            variant="outline"
                            className="bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-400"
                          >
                            Parcial
                          </Badge>
                        )}
                      </div>
                      {/* M-108 #C2 — 'skipped' é deliberado (rede não recebeu de
                          propósito): mostra discreto como "não enviado", nunca
                          como falha. */}
                      {skippedTargets.length > 0 && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Não enviado:{' '}
                          {skippedTargets
                            .map(
                              (t) => PLATFORM_LABEL[t.platform as Platform] ?? t.platform,
                            )
                            .join(', ')}
                        </p>
                      )}
                    </td>
                    {/* P1.9/M-108 #C2 — célula Motivo: falha TOTAL mostra o
                        failureReason (trunca + tooltip se longo); falha PARCIAL
                        lista o motivo por rede, prefixado pela plataforma.
                        W-27: hidden em mobile (o status já sinaliza a falha). */}
                    <td className="hidden max-w-[280px] px-4 py-3 align-top text-xs text-destructive sm:table-cell">
                      {reason ? (
                        isLong ? (
                          <Tooltip>
                            <TooltipTrigger>
                              <span className="block cursor-help truncate">
                                {reason.slice(0, REASON_TRUNCATE_AT)}…
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[320px] whitespace-pre-wrap text-left">
                              {reason}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <span className="block whitespace-pre-wrap">{reason}</span>
                        )
                      ) : partialReasons.length > 0 ? (
                        <ul className="space-y-0.5">
                          {partialReasons.map((r, i) => (
                            <li key={i} className="block whitespace-pre-wrap">
                              {r}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>

        {/* AUD-F9 — rodapé de paginação: Anterior/Próxima via ?page=N. Só aparece
            quando há mais de uma página (page>0 OU existe próxima). */}
        {(page > 0 || hasNextPage) && (
          <div className="mt-4 flex items-center justify-between">
            {page > 0 ? (
              <Link
                href={`/history?page=${page - 1}`}
                className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
              >
                ← Anterior
              </Link>
            ) : (
              <span />
            )}
            <span className="text-xs text-muted-foreground">Página {page + 1}</span>
            {hasNextPage ? (
              <Link
                href={`/history?page=${page + 1}`}
                className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted/50"
              >
                Próxima página →
              </Link>
            ) : (
              <span />
            )}
          </div>
        )}
        </TooltipProvider>
      )}
    </div>
  );
}
