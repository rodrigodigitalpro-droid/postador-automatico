import 'server-only';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  enqueueRuns,
  enqueueRunSlots,
  followerSnapshots,
  linkClicks,
  parametrosMarcaHistorico,
  publicationMetricSnapshots,
  publications,
  publicationTargets,
  radarRuns,
  socialAccounts,
  systemAlerts,
} from '@/db/schema';
import {
  type Comparacao,
  type Estado,
  type MetaSemana,
  type RetratoPost,
  type RetratoSeguidores,
  type SinalPrecoce,
  type SomaSeguidores,
  METAS,
  PRAZO_METAS,
  TEXTOS,
  agruparPor,
  calcularRoi,
  contarPor,
  chaveDaGrade,
  compararComAnteriores,
  ehOutlier,
  ganhoEmDias,
  mediana,
  metaDaSemana,
  proximaVaga,
  razao,
  receitaPorMil,
  ritmo4Semanas,
  ritmoDaMeta,
  semanasAte,
  sinalPrecoce,
  somarSeguidores,
  type RitmoMeta,
} from '@/lib/painel-dono/calculos';

// ============================================================
// P-0010 — PAINEL DO DONO (/admin/dono), etapa 1: as LEITURAS.
//
// SEGURANÇA (spec §4):
// - Quem chama já passou pelo requireAdmin() (a página faz isso na 1ª linha).
// - TODA consulta é escopada pelo userId da SESSÃO (parâmetro único desta
//   função). Nada vem da URL. Mesmo outro admin veria só as contas dele.
// - TUDO roda dentro de UMA transação READ ONLY: se alguém um dia puser uma
//   escrita aqui, o Postgres recusa.
// - Nenhum token, id do Stripe ou e-mail de cliente é selecionado.
//
// Cada bloco roda num SAVEPOINT próprio (transação aninhada do drizzle): uma
// consulta que falha vira "sem dado" naquele bloco e não derruba a página
// (sem o savepoint, um erro abortaria a transação inteira).
// ============================================================

export interface Bloco<T> {
  estado: Estado;
  valor: T | null;
  /** Rede ou tabela de onde o número vem. */
  fonte: string;
  /** ISO da última coleta (null = "sem coleta"). */
  coletadoEm: string | null;
  /** O porquê em uma linha (obrigatório em "sem dado" e "não se calcula"). */
  motivo: string | null;
  /** Texto do selo quando o estado precisa de mais contexto (ex.: A3). */
  rotuloEstado?: string;
}

const H = 60 * 60 * 1000;
const D = 24 * H;

const iso = (d: unknown): string | null => {
  if (d instanceof Date) return Number.isNaN(d.getTime()) ? null : d.toISOString();
  if (typeof d === 'string') {
    const p = new Date(d);
    return Number.isNaN(p.getTime()) ? null : p.toISOString();
  }
  return null;
};
const data = (d: unknown): Date | null => {
  const s = iso(d);
  return s ? new Date(s) : null;
};
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const maisRecente = (...ds: Array<string | null>): string | null =>
  ds.filter((d): d is string => !!d).sort().at(-1) ?? null;

function semDado<T>(fonte: string, motivo: string, extra?: Partial<Bloco<T>>): Bloco<T> {
  return { estado: 'sem_dado', valor: null, fonte, coletadoEm: null, motivo, ...extra };
}

const REDE: Record<string, string> = {
  instagram: 'Instagram',
  instagram_story: 'Stories',
  threads: 'Threads',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  x: 'X',
  linkedin: 'LinkedIn',
};
export const nomeDaRede = (p: string | null | undefined) => (p ? (REDE[p] ?? p) : 'sem rede');

// ------------------------------------------------------------
// Tipos dos blocos
// ------------------------------------------------------------

export interface ContaDono {
  id: string;
  rede: string;
  usuario: string | null;
  ativa: boolean;
  modo: string;
}

export interface ValorA1 {
  contas: ContaDono[];
  ligado: boolean;
  rodadas7d: number;
  vagasPlanejadas7d: number;
  vagasEnfileiradas7d: number;
  rodadasPuladas7d: number;
  ultimaRodada: string | null;
  ultimaAcao: string | null;
  proximoPost: { quando: string; rede: string | null } | null;
  proximasVagas: Array<{ rede: string; dia: string; vaga: string }>;
  pendentes: number;
}

export type TipoEvento = 'publicou' | 'enfileirou' | 'radar' | 'falhou' | 'alerta';

export interface EventoFeed {
  quando: string;
  tipo: TipoEvento;
  titulo: string;
  detalhe: string | null;
  link: string | null;
}

export interface ValorA2 {
  eventos: EventoFeed[];
  publicados7d: number;
  publicados30d: number;
  publicadosTotal: number;
  vagasPorLane: Array<{ lane: string; total: number }>;
  radar: { rodadas: number; achados: number; inseridos: number; erros: number };
  marcas: { linha: number; molde: number; serie: number; semente: number };
}

export interface ValorErros {
  falhasPorRede: Array<{ rede: string; total: number; motivos: Array<{ motivo: string; total: number }> }>;
  totalFalhas: number;
  alertas: Array<{ quando: string; severidade: string; assunto: string; origem: string; global: boolean }>;
}

export interface ValorA3 {
  postsSemana: number;
  comConferencia: number;
  conferenciaOk: number;
  rotuloIa: Array<{ resultado: string; total: number }>;
}

export interface PostComparado {
  publicationId: string;
  rede: string;
  formato: string;
  publicadoEm: string;
  link: string | null;
  comparacao: Comparacao;
}

export interface ValorA4 {
  posts: Array<PostComparado & { sinal: SinalPrecoce }>;
  aguardandoRetrato: number;
  retratos24hPorRede: Array<{ rede: string; total: number }>;
}

export interface ValorD3 {
  cliquesTotal: number;
  postsComLink: number;
  porPost: Array<{ publicationId: string; shortCode: string; cliques: number }>;
}

export interface ValorD6 {
  visualizacoesMes: number;
}

export interface ValorD7 {
  financeira: { estado: Estado; motivo: string };
  audiencia: { estado: Estado; atual: number | null; rotulo: string | null; ritmo: RitmoMeta | null };
  maquina: { estado: Estado; metaSemana: MetaSemana; motivo: string | null };
  semanasQueFaltam: number;
}

export interface RedeSeguidores {
  rede: string;
  ultimo: number | null;
  ultimaData: string | null;
  ganho7d: number | null;
  dias: number;
  serie: RetratoSeguidores[];
}

export interface ValorD8 {
  redes: RedeSeguidores[];
  soma: SomaSeguidores;
  ganho7dSoma: number | null;
}

export interface ValorD9 {
  outliers: PostComparado[];
  avaliados: number;
  semBase: number;
  metaSemana: MetaSemana;
  retratos7dPorRede: Array<{ rede: string; total: number }>;
}

export interface LinhaPost {
  publicationId: string;
  rede: string;
  formato: string;
  publicadoEm: string;
  link: string | null;
  views24h: number | null;
  views7d: number | null;
  viewsAgora: number | null;
  alcance: number | null;
  envios: number | null;
  salvamentos: number | null;
  curtidas: number | null;
  comentarios: number | null;
  tempoMedioMs: number | null;
  duracaoS: number | null;
}

export interface ValorD10 {
  grupos: Array<{ rede: string; formato: string; medianaMs: number | null; medianaAssistida: number | null; n: number }>;
}

export interface ValorD11 {
  medianaInstagram: number | null;
  medianaThreads: number | null;
  postsInstagram: number;
  enviosThreads: number;
}

export interface ValorD12 {
  medianaCarrossel: number | null;
  medianaReel: number | null;
  medianaGeral: number | null;
  posts: number;
}

export interface ValorD13 {
  comLinha: number;
  comMolde: number;
  porFormato: Array<{ grupo: string; mediana: number | null; n: number }>;
  porHora: Array<{ grupo: string; mediana: number | null; n: number }>;
}

export interface ValorD14 {
  mudancas: Array<{ quando: string; chave: string; regra: string | null; numero: string | null; quem: string; rede: string }>;
}

export interface ValorD15 {
  series: Array<{ nome: string; episodios: number; ultimoEpisodio: number | null }>;
}

export interface PainelDono {
  geradoEm: string;
  falhaGeral: string | null;
  a1: Bloco<ValorA1>;
  a2: Bloco<ValorA2>;
  erros: Bloco<ValorErros>;
  a3: Bloco<ValorA3>;
  a4: Bloco<ValorA4>;
  a5: Bloco<never>;
  d1: Bloco<never>;
  d2: Bloco<never>;
  d3: Bloco<ValorD3>;
  d4: Bloco<{ texto: string }>;
  d5: Bloco<number>;
  d6: Bloco<ValorD6>;
  d7: Bloco<ValorD7>;
  d8: Bloco<ValorD8>;
  d9: Bloco<ValorD9>;
  d10: Bloco<ValorD10>;
  d11: Bloco<ValorD11>;
  d12: Bloco<ValorD12>;
  d13: Bloco<ValorD13>;
  d14: Bloco<ValorD14>;
  d15: Bloco<ValorD15>;
  posts: Bloco<LinhaPost[]>;
}

// ------------------------------------------------------------
// Blocos sem consulta (não há tabela na etapa 1)
// ------------------------------------------------------------

const SEM_RECEITA = 'nenhuma tabela de receita no banco (etapa 2)';

export function blocosFixos() {
  const roi = calcularRoi(null, 0);
  return {
    a5: semDado<never>('cofre (06-Dados/Orquestrador/Fila)', 'a fila mora no cofre (etapa 3)'),
    d1: semDado<never>('nenhuma tabela', SEM_RECEITA),
    d2: semDado<never>('nenhuma tabela', 'nenhuma tabela de receita por programa (etapa 2)'),
    d4: {
      estado: 'parcial' as Estado,
      valor: { texto: TEXTOS.custoDeclarado },
      fonte: 'declarado pelo dono (Metas.md)',
      coletadoEm: null,
      motivo: TEXTOS.custoDeclaradoMotivo,
    },
    d5: {
      estado: 'nao_se_calcula' as Estado,
      valor: null,
      fonte: 'D1 e D4',
      coletadoEm: null,
      motivo: roi.estado === 'nao_se_calcula' ? roi.motivo : null,
    },
  };
}

// ------------------------------------------------------------
// A leitura
// ------------------------------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function emSavepoint<T>(tx: Tx, nome: string, fonte: string, fn: (sp: Tx) => Promise<Bloco<T>>): Promise<Bloco<T>> {
  try {
    return await tx.transaction((sp) => fn(sp as Tx));
  } catch (erro) {
    console.error(`[painel-dono] bloco ${nome} falhou`, erro instanceof Error ? erro.message : erro);
    return semDado<T>(fonte, 'a consulta falhou; o resto da página segue');
  }
}

/** Qualquer valor "ok" numa conferência (true, 'ok', { ok: true }). */
function conferenciaOk(c: unknown): boolean {
  if (!c || typeof c !== 'object') return false;
  const valores = Object.values(c as Record<string, unknown>);
  if (valores.length === 0) return false;
  return valores.every((v) => v === true || v === 'ok' || (typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === true));
}

const horaBrt = (d: Date) => (d.getUTCHours() + 21) % 24;

/**
 * Lê o painel do dono. `userId` DEVE vir da sessão (requireAdmin). Só leitura.
 */
export async function lerPainelDono(userId: string, agora: Date = new Date()): Promise<PainelDono> {
  const fixos = blocosFixos();
  const t7 = new Date(agora.getTime() - 7 * D);
  const t30 = new Date(agora.getTime() - 30 * D);
  const t48h = new Date(agora.getTime() - 48 * H);
  const t24h = new Date(agora.getTime() - 24 * H);
  const t2h = new Date(agora.getTime() - 2 * H);
  const inicioSerie = new Date(agora.getTime() - 120 * D).toISOString().slice(0, 10);
  // Mês corrente em BRT.
  const brt = new Date(agora.getTime() - 3 * H);
  const inicioMes = new Date(Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), 1, 3, 0, 0));

  const vazio = (motivo: string): PainelDono => {
    const sd = <T,>(fonte: string) => semDado<T>(fonte, motivo);
    return {
      geradoEm: agora.toISOString(),
      falhaGeral: motivo,
      ...fixos,
      a1: sd('social_accounts · enqueue_runs'),
      a2: sd('publications · publication_targets'),
      erros: sd('publication_targets · system_alerts'),
      a3: sd('publications.conferencia_marca'),
      a4: sd('publication_metric_snapshots (24h)'),
      d3: sd('link_clicks'),
      d6: { ...sd<ValorD6>('publications.views'), estado: 'nao_se_calcula' },
      d7: sd('D1 · D8 · D9'),
      d8: sd('follower_snapshots'),
      d9: sd('publication_metric_snapshots (7d)'),
      d10: sd('publication_metric_snapshots.avg_watch_ms'),
      d11: sd('publications.shares'),
      d12: sd('publications.saves'),
      d13: sd('publications.brand_line'),
      d14: sd('parametros_marca_historico'),
      d15: sd('publications.series_name'),
      posts: sd('publications'),
    };
  };

  try {
    return await db.transaction(
      async (tx) => {
        // ── Contas do dono (sem tokens: só o que a tela mostra). ──
        const contasRaw = await tx
          .select({
            id: socialAccounts.id,
            platform: socialAccounts.platform,
            username: socialAccounts.platformUsername,
            isActive: socialAccounts.isActive,
            mode: socialAccounts.autoPublishMode,
            parametros: socialAccounts.parametrosMarca,
          })
          .from(socialAccounts)
          .where(eq(socialAccounts.userId, userId));
        const contas: ContaDono[] = contasRaw.map((c) => ({
          id: c.id,
          rede: c.platform,
          usuario: c.username,
          ativa: c.isActive,
          modo: c.mode,
        }));
        const idsContas = contasRaw.map((c) => c.id);
        const redeDaConta = new Map(contasRaw.map((c) => [c.id, c.platform]));

        // ── A1 status da automação ─────────────────────────────
        const a1 = await emSavepoint<ValorA1>(tx, 'A1', 'social_accounts · enqueue_runs · publications', async (sp) => {
          const [runs] = await sp
            .select({
              rodadas: sql<number>`count(*) filter (where ${enqueueRuns.ranAt} >= ${t7.toISOString()}::timestamptz)`.mapWith(Number),
              planejadas: sql<number>`coalesce(sum(${enqueueRuns.slotsPlanned}) filter (where ${enqueueRuns.ranAt} >= ${t7.toISOString()}::timestamptz), 0)`.mapWith(Number),
              enfileiradas: sql<number>`coalesce(sum(${enqueueRuns.slotsEnqueued}) filter (where ${enqueueRuns.ranAt} >= ${t7.toISOString()}::timestamptz), 0)`.mapWith(Number),
              puladas: sql<number>`count(*) filter (where ${enqueueRuns.ranAt} >= ${t7.toISOString()}::timestamptz and ${enqueueRuns.skipReason} is not null)`.mapWith(Number),
              ultima: sql<string | null>`max(${enqueueRuns.ranAt})`,
            })
            .from(enqueueRuns)
            .where(eq(enqueueRuns.userId, userId));
          const [pubs] = await sp
            .select({
              ultimoPost: sql<string | null>`max(${publications.publishedAt})`,
              pendentes: sql<number>`count(*) filter (where ${publications.status} = 'pending')`.mapWith(Number),
            })
            .from(publications)
            .where(eq(publications.userId, userId));
          const [proximo] = await sp
            .select({ quando: publications.scheduledFor, conta: publications.socialAccountId })
            .from(publications)
            .where(
              and(
                eq(publications.userId, userId),
                inArray(publications.status, ['pending', 'approved']),
                gte(publications.scheduledFor, agora),
              ),
            )
            .orderBy(publications.scheduledFor)
            .limit(1);
          const [radar] = await sp
            .select({ ultima: sql<string | null>`max(${radarRuns.ranAt})` })
            .from(radarRuns)
            .where(eq(radarRuns.userId, userId));

          const ultimaRodada = iso(runs?.ultima);
          const ligado =
            contas.some((c) => c.ativa) && !!ultimaRodada && new Date(ultimaRodada).getTime() >= t2h.getTime();
          const proximasVagas: ValorA1['proximasVagas'] = [];
          if (!proximo) {
            for (const c of contasRaw) {
              const chave = chaveDaGrade(c.platform);
              const grade = (c.parametros as { vagas_semana?: Record<string, Record<string, string>> } | null)
                ?.vagas_semana;
              const vaga = chave ? proximaVaga(grade?.[chave], agora) : null;
              if (vaga) proximasVagas.push({ rede: nomeDaRede(c.platform), dia: vaga.dia, vaga: vaga.vaga });
            }
          }
          const valor: ValorA1 = {
            contas,
            ligado,
            rodadas7d: num(runs?.rodadas),
            vagasPlanejadas7d: num(runs?.planejadas),
            vagasEnfileiradas7d: num(runs?.enfileiradas),
            rodadasPuladas7d: num(runs?.puladas),
            ultimaRodada,
            ultimaAcao: maisRecente(ultimaRodada, iso(pubs?.ultimoPost), iso(radar?.ultima)),
            proximoPost: proximo?.quando
              ? { quando: iso(proximo.quando)!, rede: nomeDaRede(redeDaConta.get(proximo.conta)) }
              : null,
            proximasVagas,
            pendentes: num(pubs?.pendentes),
          };
          if (contas.length === 0) {
            return semDado<ValorA1>('social_accounts', 'nenhuma conta ligada a este usuário');
          }
          return {
            estado: 'com_dado',
            valor,
            fonte: 'social_accounts · enqueue_runs · publications · radar_runs',
            coletadoEm: valor.ultimaAcao,
            motivo: null,
          };
        });

        // ── A2 feed + erros ────────────────────────────────────
        let falhasRaw: Array<{ platform: string; reason: string | null; quando: unknown; format: string }> = [];
        const a2 = await emSavepoint<ValorA2>(tx, 'A2', 'publications · publication_targets · enqueue_runs · radar_runs', async (sp) => {
          const quandoTarget = sql`coalesce(${publicationTargets.publishedAt}, ${publicationTargets.createdAt})`;
          const publicadosRaw = await sp
            .select({
              pubId: publications.id,
              platform: publicationTargets.platform,
              quando: publicationTargets.publishedAt,
              format: publications.format,
              permalink: publications.permalink,
            })
            .from(publicationTargets)
            .innerJoin(publications, eq(publications.id, publicationTargets.publicationId))
            .where(
              and(
                eq(publications.userId, userId),
                eq(publicationTargets.status, 'published'),
                gte(publicationTargets.publishedAt, t7),
              ),
            )
            .orderBy(desc(publicationTargets.publishedAt))
            .limit(100);
          falhasRaw = await sp
            .select({
              platform: publicationTargets.platform,
              reason: publicationTargets.failureReason,
              quando: quandoTarget,
              format: publications.format,
            })
            .from(publicationTargets)
            .innerJoin(publications, eq(publications.id, publicationTargets.publicationId))
            .where(and(eq(publications.userId, userId), eq(publicationTargets.status, 'failed'), sql`${quandoTarget} >= ${t7.toISOString()}::timestamptz`))
            .orderBy(sql`${quandoTarget} desc`)
            .limit(200);
          const slots = await sp
            .select({
              quando: enqueueRunSlots.createdAt,
              lane: enqueueRunSlots.laneUsed,
              motivo: enqueueRunSlots.emptyReason,
              formato: enqueueRunSlots.formatPicked,
            })
            .from(enqueueRunSlots)
            .innerJoin(enqueueRuns, eq(enqueueRuns.id, enqueueRunSlots.runId))
            .where(and(eq(enqueueRuns.userId, userId), gte(enqueueRunSlots.createdAt, t7)))
            .orderBy(desc(enqueueRunSlots.createdAt))
            .limit(200);
          const radar = await sp
            .select({
              quando: radarRuns.ranAt,
              found: radarRuns.found,
              inserted: radarRuns.inserted,
              error: radarRuns.error,
            })
            .from(radarRuns)
            .where(and(eq(radarRuns.userId, userId), gte(radarRuns.ranAt, t7)))
            .orderBy(desc(radarRuns.ranAt))
            .limit(100);
          const [contagem] = await sp
            .select({
              d7: sql<number>`count(*) filter (where ${publications.publishedAt} >= ${t7.toISOString()}::timestamptz)`.mapWith(Number),
              d30: sql<number>`count(*) filter (where ${publications.publishedAt} >= ${t30.toISOString()}::timestamptz)`.mapWith(Number),
              total: sql<number>`count(*) filter (where ${publications.status} = 'published')`.mapWith(Number),
              linha: sql<number>`count(*) filter (where ${publications.brandLine} is not null)`.mapWith(Number),
              molde: sql<number>`count(*) filter (where ${publications.openingMold} is not null)`.mapWith(Number),
              serie: sql<number>`count(*) filter (where ${publications.seriesName} is not null)`.mapWith(Number),
              semente: sql<number>`count(*) filter (where ${publications.seedType} is not null)`.mapWith(Number),
            })
            .from(publications)
            .where(eq(publications.userId, userId));

          // Agrupa o publicado por post (uma linha do feed por post, com as redes).
          const porPost = agruparPor(
            publicadosRaw.filter((p) => data(p.quando) != null),
            (p) => p.pubId,
          ).map(([, linhas]) => ({
            quando: linhas.map((l) => iso(l.quando)!).sort().at(-1)!,
            redes: linhas.map((l) => nomeDaRede(l.platform)),
            format: linhas[0].format,
            link: linhas[0].permalink,
          }));
          const eventos: EventoFeed[] = [
            ...porPost.map((p) => ({
              quando: p.quando,
              tipo: 'publicou' as const,
              titulo: `Publicou ${p.format}`,
              detalhe: p.redes.join(', '),
              link: p.link,
            })),
            ...falhasRaw.slice(0, 40).flatMap((f) => {
              const q = iso(f.quando);
              return q
                ? [{ quando: q, tipo: 'falhou' as const, titulo: `Falhou no ${nomeDaRede(f.platform)}`, detalhe: f.reason ?? 'sem motivo gravado', link: null }]
                : [];
            }),
            ...slots.flatMap((s) => {
              const q = iso(s.quando);
              if (!q) return [];
              return [
                {
                  quando: q,
                  tipo: 'enfileirou' as const,
                  titulo: `Vaga: ${s.lane ?? 'sem lane'}`,
                  detalhe: [s.formato, s.motivo].filter(Boolean).join(' · ') || null,
                  link: null,
                },
              ];
            }),
            ...radar.flatMap((r) => {
              const q = iso(r.quando);
              return q
                ? [
                    {
                      quando: q,
                      tipo: 'radar' as const,
                      titulo: r.error ? 'Radar com erro' : 'Radar rodou',
                      detalhe: r.error ? r.error : `achou ${r.found}, inseriu ${r.inserted}`,
                      link: null,
                    },
                  ]
                : [];
            }),
          ]
            .sort((a, b) => b.quando.localeCompare(a.quando))
            .slice(0, 60);


          const valor: ValorA2 = {
            eventos,
            publicados7d: num(contagem?.d7),
            publicados30d: num(contagem?.d30),
            publicadosTotal: num(contagem?.total),
            vagasPorLane: contarPor(slots, (s) => s.lane ?? 'sem lane').map((c) => ({ lane: c.chave, total: c.total })),
            radar: {
              rodadas: radar.length,
              achados: radar.reduce((s, r) => s + num(r.found), 0),
              inseridos: radar.reduce((s, r) => s + num(r.inserted), 0),
              erros: radar.filter((r) => r.error).length,
            },
            marcas: {
              linha: num(contagem?.linha),
              molde: num(contagem?.molde),
              serie: num(contagem?.serie),
              semente: num(contagem?.semente),
            },
          };
          return {
            estado: eventos.length > 0 ? 'com_dado' : 'zero',
            valor,
            fonte: 'publications · publication_targets · enqueue_run_slots · radar_runs',
            coletadoEm: eventos[0]?.quando ?? null,
            motivo:
              valor.marcas.linha === 0 && valor.marcas.molde === 0
                ? 'marcas de linha e molde: sem dado (o produtor ainda não grava)'
                : null,
          };
        });

        const erros = await emSavepoint<ValorErros>(tx, 'erros', 'publication_targets · system_alerts', async (sp) => {
          const alertas = await sp
            .select({
              quando: systemAlerts.createdAt,
              severidade: systemAlerts.severity,
              assunto: systemAlerts.subject,
              origem: systemAlerts.source,
              dono: systemAlerts.userId,
            })
            .from(systemAlerts)
            // Os do próprio dono + os operacionais (user_id nulo); quem chega
            // aqui é admin (W-45: admin pode ver os operacionais).
            .where(and(gte(systemAlerts.createdAt, t7), or(eq(systemAlerts.userId, userId), isNull(systemAlerts.userId))))
            .orderBy(desc(systemAlerts.createdAt))
            .limit(30);
          const falhasPorRede = agruparPor(falhasRaw, (f) => nomeDaRede(f.platform))
            .map(([rede, lista]) => ({
              rede,
              total: lista.length,
              motivos: contarPor(lista, (f) => (f.reason ?? 'sem motivo gravado').slice(0, 140))
                .slice(0, 3)
                .map((c) => ({ motivo: c.chave, total: c.total })),
            }))
            .sort((a, b) => b.total - a.total);
          const valor: ValorErros = {
            falhasPorRede,
            totalFalhas: falhasRaw.length,
            alertas: alertas.map((a) => ({
              quando: iso(a.quando) ?? '',
              severidade: a.severidade,
              assunto: a.assunto,
              origem: a.origem,
              global: a.dono == null,
            })),
          };
          return {
            estado: falhasRaw.length + alertas.length > 0 ? 'com_dado' : 'zero',
            valor,
            // Falha = envio por rede criado (ou publicado) nos últimos 7 d. Não
            // usa publications.updated_at: a coleta de métricas mexe nele a cada
            // 6 h e traria falhas antigas para a semana (41 contra 8 em 06/12).
            fonte: 'publication_targets (envios dos últimos 7 d) · system_alerts (7 d)',
            coletadoEm: maisRecente(iso(falhasRaw[0]?.quando), valor.alertas[0]?.quando ?? null),
            motivo: null,
          };
        });

        // ── A3 conferência das regras da marca ────────────────
        const a3 = await emSavepoint<ValorA3>(tx, 'A3', 'publications.conferencia_marca · publication_targets.ai_label_check', async (sp) => {
          const semana = await sp
            .select({ conferencia: publications.conferenciaMarca })
            .from(publications)
            .where(and(eq(publications.userId, userId), gte(publications.publishedAt, t7)));
          const rotulo = await sp
            .select({
              resultado: publicationTargets.aiLabelCheck,
              total: sql<number>`count(*)`.mapWith(Number),
              ultima: sql<string | null>`max(${publicationTargets.aiLabelCheckedAt})`,
            })
            .from(publicationTargets)
            .innerJoin(publications, eq(publications.id, publicationTargets.publicationId))
            .where(and(eq(publications.userId, userId), isNotNull(publicationTargets.aiLabelCheck)))
            .groupBy(publicationTargets.aiLabelCheck);
          const comConferencia = semana.filter((s) => s.conferencia != null).length;
          const valor: ValorA3 = {
            postsSemana: semana.length,
            comConferencia,
            conferenciaOk: semana.filter((s) => conferenciaOk(s.conferencia)).length,
            rotuloIa: rotulo.map((r) => ({ resultado: r.resultado ?? '?', total: num(r.total) })),
          };
          const ultimaIa = maisRecente(...rotulo.map((r) => iso(r.ultima)));
          if (comConferencia > 0) {
            return { estado: 'com_dado', valor, fonte: 'publications.conferencia_marca', coletadoEm: ultimaIa, motivo: null };
          }
          if (rotulo.length > 0) {
            return {
              estado: 'parcial',
              rotuloEstado: TEXTOS.rotuloA3,
              valor,
              fonte: 'publication_targets.ai_label_check',
              coletadoEm: ultimaIa,
              motivo: 'conferencia_marca em 0 posts: o produtor ainda não grava; só o rótulo de IA é conferido',
            };
          }
          return semDado<ValorA3>('publications.conferencia_marca', 'conferencia_marca em 0 posts e nenhum rótulo de IA conferido', { valor });
        });

        // ── Retratos 24 h e 7 d (base de A4, D9, D10 e da tabela) ─
        type Retrato = RetratoPost & { checkpoint: string; avgWatchMs: number | null; permalink: string | null; coletadoEm: string | null };
        let retratos: Retrato[] = [];
        const lerRetratos = await emSavepoint<Retrato[]>(tx, 'retratos', 'publication_metric_snapshots', async (sp) => {
          const linhas = await sp
            .select({
              publicationId: publicationMetricSnapshots.publicationId,
              platform: publicationMetricSnapshots.platform,
              checkpoint: publicationMetricSnapshots.checkpoint,
              views: publicationMetricSnapshots.views,
              reach: publicationMetricSnapshots.reach,
              avgWatchMs: publicationMetricSnapshots.avgWatchMs,
              coletadoEm: publicationMetricSnapshots.collectedAt,
              format: publications.format,
              publishedAt: publications.publishedAt,
              permalink: publications.permalink,
            })
            .from(publicationMetricSnapshots)
            .innerJoin(publications, eq(publications.id, publicationMetricSnapshots.publicationId))
            .where(eq(publications.userId, userId))
            .orderBy(desc(publications.publishedAt))
            .limit(2000);
          const lista: Retrato[] = linhas.flatMap((l) => {
            const p = data(l.publishedAt);
            return p
              ? [{ ...l, publishedAt: p, coletadoEm: iso(l.coletadoEm) }]
              : [];
          });
          return { estado: lista.length ? 'com_dado' : 'zero', valor: lista, fonte: '', coletadoEm: null, motivo: null };
        });
        retratos = lerRetratos.valor ?? [];
        const retratosOk = lerRetratos.estado !== 'sem_dado';
        const de = (cp: string) => retratos.filter((r) => r.checkpoint === cp);
        const contarPorRede = (lista: Retrato[]) =>
          contarPor(lista, (r) => nomeDaRede(r.platform)).map((c) => ({ rede: c.chave, total: c.total }));
        const comparar = (r: Retrato, lista: Retrato[]): PostComparado => ({
          publicationId: r.publicationId,
          rede: nomeDaRede(r.platform),
          formato: r.format,
          publicadoEm: r.publishedAt.toISOString(),
          link: r.permalink,
          comparacao: compararComAnteriores(r, lista),
        });

        // ── A4 primeiras 24 h ─────────────────────────────────
        const a4 = await emSavepoint<ValorA4>(tx, 'A4', 'publication_metric_snapshots (24h)', async (sp) => {
          if (!retratosOk) throw new Error('retratos indisponíveis');
          const r24 = de('24h');
          const recentes = r24.filter((r) => r.publishedAt >= t48h);
          const [contagem24h] = await sp
            .select({ ultimas24h: sql<number>`count(*)`.mapWith(Number) })
            .from(publications)
            .where(and(eq(publications.userId, userId), gte(publications.publishedAt, t24h)));
          const posts = recentes.map((r) => {
            const c = comparar(r, r24);
            return { ...c, sinal: sinalPrecoce(c.comparacao) };
          });
          const valor: ValorA4 = { posts, aguardandoRetrato: num(contagem24h?.ultimas24h), retratos24hPorRede: contarPorRede(r24) };
          const ultima = maisRecente(...r24.map((r) => r.coletadoEm));
          if (posts.length === 0) {
            return {
              estado: 'zero',
              valor,
              fonte: 'publication_metric_snapshots (24h)',
              coletadoEm: ultima,
              motivo: `nenhum post com retrato de 24 h nas últimas 48 h; ${valor.aguardandoRetrato} post(s) publicados nas últimas 24 h aguardam o retrato`,
            };
          }
          const todosSemBase = posts.every((p) => p.sinal === 'sem_base');
          return {
            estado: todosSemBase ? 'parcial' : 'com_dado',
            valor,
            fonte: 'publication_metric_snapshots (24h)',
            coletadoEm: ultima,
            motivo: todosSemBase ? 'menos de 5 posts anteriores na rede: sem base para comparar' : null,
          };
        });

        // ── D9 outliers 7 d ────────────────────────────────────
        let comparacoes7d: PostComparado[] = [];
        const d9 = await emSavepoint<ValorD9>(tx, 'D9', 'publication_metric_snapshots (7d)', async () => {
          if (!retratosOk) throw new Error('retratos indisponíveis');
          const r7 = de('7d');
          comparacoes7d = r7.filter((r) => r.publishedAt >= t30).map((r) => comparar(r, r7));
          const daSemana = r7
            .filter((r) => r.coletadoEm && new Date(r.coletadoEm) >= t7)
            .map((r) => compararComAnteriores(r, r7));
          const valor: ValorD9 = {
            outliers: comparacoes7d.filter((c) => ehOutlier(c.comparacao)),
            avaliados: comparacoes7d.length,
            semBase: comparacoes7d.filter((c) => c.comparacao.base === 'sem_base').length,
            metaSemana: metaDaSemana(daSemana),
            retratos7dPorRede: contarPorRede(r7),
          };
          if (r7.length === 0) {
            return semDado<ValorD9>('publication_metric_snapshots (7d)', 'nenhum retrato de 7 d gravado ainda', { valor });
          }
          return {
            estado: valor.semBase > 0 ? 'parcial' : 'com_dado',
            valor,
            fonte: 'publication_metric_snapshots (7d) · carrossel usa o alcance',
            coletadoEm: maisRecente(...r7.map((r) => r.coletadoEm)),
            motivo: valor.semBase > 0 ? `${valor.semBase} post(s) sem base: menos de 5 anteriores na rede` : null,
          };
        });

        // ── D8 seguidores ──────────────────────────────────────
        const d8 = await emSavepoint<ValorD8>(tx, 'D8', 'follower_snapshots', async (sp) => {
          if (idsContas.length === 0) return semDado<ValorD8>('follower_snapshots', 'nenhuma conta ligada');
          const linhas = await sp
            .select({
              conta: followerSnapshots.socialAccountId,
              followers: followerSnapshots.followers,
              capturedDate: followerSnapshots.capturedDate,
            })
            .from(followerSnapshots)
            .where(
              and(
                inArray(followerSnapshots.socialAccountId, idsContas),
                gte(followerSnapshots.capturedDate, inicioSerie),
              ),
            )
            .orderBy(followerSnapshots.capturedDate);
          const diasRaw = await sp
            .select({
              conta: followerSnapshots.socialAccountId,
              dias: sql<number>`count(*)`.mapWith(Number),
            })
            .from(followerSnapshots)
            .where(inArray(followerSnapshots.socialAccountId, idsContas))
            .groupBy(followerSnapshots.socialAccountId);
          const dias = Object.fromEntries(diasRaw.map((d) => [d.conta, num(d.dias)])) as Record<string, number>;
          const redes: RedeSeguidores[] = contasRaw.map((c) => {
            const serie = linhas
              .filter((l) => l.conta === c.id)
              .map((l) => ({ capturedDate: l.capturedDate, followers: l.followers }));
            const ultimo = serie.at(-1) ?? null;
            return {
              rede: nomeDaRede(c.platform),
              ultimo: ultimo?.followers ?? null,
              ultimaData: ultimo?.capturedDate ?? null,
              ganho7d: ganhoEmDias(serie, 7),
              dias: num(dias[c.id]),
              serie,
            };
          });
          const soma = somarSeguidores(redes.map((r) => ({ rede: r.rede, ultimo: r.ultimo })));
          const comDado = redes.filter((r) => r.ultimo != null);
          const ganho7dSoma =
            comDado.length > 0 && comDado.every((r) => r.ganho7d != null)
              ? comDado.reduce((s, r) => s + (r.ganho7d ?? 0), 0)
              : null;
          const ultimaData = maisRecente(...redes.map((r) => r.ultimaData));
          return {
            estado: soma.estado,
            valor: { redes, soma, ganho7dSoma },
            fonte: 'follower_snapshots (1 retrato por conta por dia, UTC)',
            coletadoEm: ultimaData ? `${ultimaData}T00:00:00.000Z` : null,
            motivo: soma.rotulo,
          };
        });

        // ── D7 metas ───────────────────────────────────────────
        const semanasQueFaltam = semanasAte(PRAZO_METAS, agora);
        const d7: Bloco<ValorD7> = (() => {
          const v8 = d8.valor;
          let ritmo: RitmoMeta | null = null;
          if (v8 && v8.soma.total != null) {
            const ritmos = v8.redes.filter((r) => r.ultimo != null).map((r) => ritmo4Semanas(r.serie));
            const ritmoSoma = ritmos.every((r) => r != null) ? ritmos.reduce<number>((s, r) => s + (r ?? 0), 0) : null;
            ritmo = ritmoDaMeta(v8.soma.total, METAS.audiencia.alvo, semanasQueFaltam, ritmoSoma);
          }
          const metaSemana = d9.valor?.metaSemana ?? 'sem_dado';
          const maquinaEstado: Estado = metaSemana === 'sem_dado' ? 'sem_dado' : metaSemana === 'parcial' ? 'parcial' : 'com_dado';
          const valor: ValorD7 = {
            financeira: { estado: 'sem_dado', motivo: SEM_RECEITA },
            audiencia: {
              estado: v8?.soma.estado ?? 'sem_dado',
              atual: v8?.soma.total ?? null,
              rotulo: v8?.soma.rotulo ?? null,
              ritmo,
            },
            maquina: {
              estado: maquinaEstado,
              metaSemana,
              motivo: maquinaEstado === 'com_dado' ? null : 'sem base até haver retratos de 7 d suficientes',
            },
            semanasQueFaltam,
          };
          return {
            estado: 'parcial',
            valor,
            fonte: 'D1 · D8 · D9 · metas do Metas.md',
            coletadoEm: d8.coletadoEm,
            motivo: 'a meta financeira é sem dado na etapa 1',
          };
        })();

        // ── Posts dos últimos 30 dias (tabela + D10, D11, D12, D6) ─
        type PostRaw = {
          id: string;
          format: string;
          publishedAt: unknown;
          permalink: string | null;
          conta: string;
          views: number | null;
          reach: number | null;
          saves: number | null;
          shares: number | null;
          likes: number | null;
          comments: number | null;
          avgWatchMs: number | null;
          durationSeconds: number | null;
          metricsAt: unknown;
          shortCode: string | null;
        };
        let posts30: PostRaw[] = [];
        const posts = await emSavepoint<LinhaPost[]>(tx, 'posts', 'publications', async (sp) => {
          posts30 = await sp
            .select({
              id: publications.id,
              format: publications.format,
              publishedAt: publications.publishedAt,
              permalink: publications.permalink,
              conta: publications.socialAccountId,
              views: publications.views,
              reach: publications.reach,
              saves: publications.saves,
              shares: publications.shares,
              likes: publications.likes,
              comments: publications.comments,
              avgWatchMs: publications.avgWatchMs,
              durationSeconds: publications.durationSeconds,
              metricsAt: publications.metricsCollectedAt,
              shortCode: publications.shortCode,
            })
            .from(publications)
            .where(and(eq(publications.userId, userId), eq(publications.status, 'published'), gte(publications.publishedAt, t30)))
            .orderBy(desc(publications.publishedAt))
            .limit(200);
          const retrato = (id: string, rede: string | undefined, cp: string) =>
            retratos.find((r) => r.publicationId === id && r.platform === rede && r.checkpoint === cp) ?? null;
          const linhas: LinhaPost[] = posts30.map((p) => {
            const rede = redeDaConta.get(p.conta);
            const r24 = retrato(p.id, rede, '24h');
            const r7 = retrato(p.id, rede, '7d');
            return {
              publicationId: p.id,
              rede: nomeDaRede(rede),
              formato: p.format,
              publicadoEm: iso(p.publishedAt) ?? '',
              link: p.permalink,
              views24h: r24 ? (p.format === 'carousel' ? r24.reach : r24.views) : null,
              views7d: r7 ? (p.format === 'carousel' ? r7.reach : r7.views) : null,
              viewsAgora: p.views,
              alcance: p.reach,
              envios: p.shares,
              salvamentos: p.saves,
              curtidas: p.likes,
              comentarios: p.comments,
              tempoMedioMs: p.avgWatchMs,
              duracaoS: p.durationSeconds,
            };
          });
          return {
            estado: linhas.length ? 'com_dado' : 'zero',
            valor: linhas,
            fonte: 'publications (30 d) · publication_metric_snapshots',
            coletadoEm: maisRecente(...posts30.map((p) => iso(p.metricsAt))),
            motivo: linhas.length ? null : 'nenhum post publicado nos últimos 30 dias',
          };
        });

        const d10: Bloco<ValorD10> = (() => {
          const comTempo = posts30.filter((p) => p.avgWatchMs != null);
          const lista = agruparPor(comTempo, (p) => `${nomeDaRede(redeDaConta.get(p.conta))}|${p.format}`).map(
            ([, grupo]) => ({
              rede: nomeDaRede(redeDaConta.get(grupo[0].conta)),
              formato: grupo[0].format,
              medianaMs: mediana(grupo.map((p) => p.avgWatchMs ?? NaN)),
              medianaAssistida: mediana(
                grupo
                  .map((p) => razao(p.avgWatchMs, p.durationSeconds != null ? p.durationSeconds * 1000 : null))
                  .filter((f): f is number => f != null),
              ),
              n: grupo.length,
            }),
          );
          if (lista.length === 0) {
            return semDado<ValorD10>('publications.avg_watch_ms', 'nenhum post dos últimos 30 dias com tempo médio assistido');
          }
          return {
            estado: 'parcial',
            valor: { grupos: lista },
            fonte: 'publications.avg_watch_ms · duration_seconds (30 d)',
            coletadoEm: posts.coletadoEm,
            motivo: 'taxa de pulo e "visualizados x deslizados": sem dado',
          };
        })();

        const d11 = await emSavepoint<ValorD11>(tx, 'D11', 'publications.shares · publication_targets (Threads)', async (sp) => {
          const ig = posts30.filter((p) => redeDaConta.get(p.conta) === 'instagram');
          const fracIg = ig.map((p) => razao(p.shares, p.reach)).filter((f): f is number => f != null);
          const threads = await sp
            .select({ shares: publicationTargets.shares, reach: publicationTargets.reach })
            .from(publicationTargets)
            .innerJoin(publications, eq(publications.id, publicationTargets.publicationId))
            .where(
              and(
                eq(publications.userId, userId),
                eq(publicationTargets.platform, 'threads'),
                isNotNull(publicationTargets.reach),
                gte(publicationTargets.publishedAt, t30),
              ),
            );
          const fracTh = threads.map((t) => razao(t.shares, t.reach)).filter((f): f is number => f != null);
          const valor: ValorD11 = {
            medianaInstagram: mediana(fracIg),
            medianaThreads: mediana(fracTh),
            postsInstagram: fracIg.length,
            enviosThreads: fracTh.length,
          };
          if (fracIg.length === 0 && fracTh.length === 0) {
            return semDado<ValorD11>('publications.shares', 'nenhum post com envios e alcance nos últimos 30 dias');
          }
          return {
            estado: fracIg.length > 0 && fracTh.length > 0 ? 'com_dado' : 'parcial',
            valor,
            fonte: 'envios ÷ alcance (30 d) · Threads por publication_targets',
            coletadoEm: posts.coletadoEm,
            motivo: fracTh.length === 0 ? 'Threads: sem alcance gravado nos envios' : fracIg.length === 0 ? 'Instagram: sem dado' : null,
          };
        });

        const d12: Bloco<ValorD12> = (() => {
          const frac = (lista: PostRaw[]) => lista.map((p) => razao(p.saves, p.reach)).filter((f): f is number => f != null);
          const todos = frac(posts30);
          if (todos.length === 0) {
            return semDado<ValorD12>('publications.saves', 'nenhum post com salvamentos e alcance nos últimos 30 dias');
          }
          return {
            estado: 'com_dado',
            valor: {
              medianaCarrossel: mediana(frac(posts30.filter((p) => p.format === 'carousel'))),
              medianaReel: mediana(frac(posts30.filter((p) => p.format === 'reel'))),
              medianaGeral: mediana(todos),
              posts: todos.length,
            },
            fonte: 'salvamentos ÷ alcance (30 d)',
            coletadoEm: posts.coletadoEm,
            motivo: null,
          };
        })();

        const d6: Bloco<ValorD6> = (() => {
          const doMes = posts30.filter((p) => {
            const q = data(p.publishedAt);
            return q != null && q >= inicioMes;
          });
          const visualizacoesMes = doMes.reduce((s, p) => s + num(p.views), 0);
          const calc = receitaPorMil(null, visualizacoesMes);
          return {
            estado: 'nao_se_calcula',
            valor: { visualizacoesMes },
            fonte: 'publications.views (mês) · receita: nenhuma',
            coletadoEm: posts.coletadoEm,
            motivo: calc.estado === 'nao_se_calcula' ? `${calc.motivo} (as visualizações existem)` : null,
          };
        })();

        // ── D3 cliques ─────────────────────────────────────────
        const d3 = await emSavepoint<ValorD3>(tx, 'D3', 'link_clicks', async (sp) => {
          const porPost = await sp
            .select({
              publicationId: linkClicks.publicationId,
              shortCode: linkClicks.shortCode,
              cliques: sql<number>`count(*)`.mapWith(Number),
            })
            .from(linkClicks)
            .where(eq(linkClicks.userId, userId))
            .groupBy(linkClicks.publicationId, linkClicks.shortCode)
            .orderBy(sql`count(*) desc`)
            .limit(20);
          const [comLink] = await sp
            .select({ n: sql<number>`count(*)`.mapWith(Number) })
            .from(publications)
            .where(and(eq(publications.userId, userId), isNotNull(publications.shortCode)));
          const valor: ValorD3 = {
            cliquesTotal: porPost.reduce((s, p) => s + num(p.cliques), 0),
            postsComLink: num(comLink?.n),
            porPost: porPost.map((p) => ({ publicationId: p.publicationId ?? '', shortCode: p.shortCode, cliques: num(p.cliques) })),
          };
          return {
            estado: valor.cliquesTotal > 0 ? 'com_dado' : 'zero',
            valor,
            fonte: 'link_clicks · publications.short_code',
            coletadoEm: null,
            motivo: 'conversão por cupom: sem dado',
          };
        });

        // ── D13 por grupo ──────────────────────────────────────
        const d13: Bloco<ValorD13> = (() => {
          const marcas = a2.valor?.marcas;
          const agrupar = (chave: (c: PostComparado) => string) =>
            agruparPor(
              comparacoes7d.filter((c) => c.comparacao.multiplo != null),
              chave,
            ).map(([grupo, lista]) => ({
              grupo,
              mediana: mediana(lista.map((c) => c.comparacao.multiplo ?? NaN)),
              n: lista.length,
            }));
          const porFormato = agrupar((c) => `${c.rede} · ${c.formato}`);
          const porHora = agrupar((c) => `${String(horaBrt(new Date(c.publicadoEm))).padStart(2, '0')}h`);
          const valor: ValorD13 = { comLinha: marcas?.linha ?? 0, comMolde: marcas?.molde ?? 0, porFormato, porHora };
          return {
            estado: valor.comLinha === 0 && porFormato.length === 0 ? 'sem_dado' : 'parcial',
            rotuloEstado: valor.comLinha === 0 ? 'sem dado (formato e horário: parcial)' : undefined,
            valor,
            fonte: 'publications.brand_line · opening_mold · D9',
            coletadoEm: d9.coletadoEm,
            motivo: valor.comLinha === 0 ? 'linha e molde em 0 posts: o produtor ainda não grava' : null,
          };
        })();

        // ── D14 feed do loop ───────────────────────────────────
        const d14 = await emSavepoint<ValorD14>(tx, 'D14', 'parametros_marca_historico', async (sp) => {
          const linhas = await sp
            .select({
              quando: parametrosMarcaHistorico.criadoEm,
              chave: parametrosMarcaHistorico.chave,
              regra: parametrosMarcaHistorico.regra,
              numero: parametrosMarcaHistorico.numero,
              quem: parametrosMarcaHistorico.quem,
              platform: socialAccounts.platform,
            })
            .from(parametrosMarcaHistorico)
            .innerJoin(socialAccounts, eq(socialAccounts.id, parametrosMarcaHistorico.socialAccountId))
            .where(eq(socialAccounts.userId, userId))
            .orderBy(desc(parametrosMarcaHistorico.criadoEm))
            .limit(20);
          const valor: ValorD14 = {
            mudancas: linhas.map((l) => ({
              quando: iso(l.quando) ?? '',
              chave: l.chave,
              regra: l.regra,
              numero: l.numero,
              quem: l.quem,
              rede: nomeDaRede(l.platform),
            })),
          };
          return {
            estado: linhas.length ? 'parcial' : 'zero',
            valor,
            fonte: 'parametros_marca_historico',
            coletadoEm: valor.mudancas[0]?.quando ?? null,
            motivo: 'efeito medido de cada mudança: sem dado',
          };
        });

        // ── D15 séries ─────────────────────────────────────────
        const d15 = await emSavepoint<ValorD15>(tx, 'D15', 'publications.series_name', async (sp) => {
          const linhas = await sp
            .select({
              nome: publications.seriesName,
              episodios: sql<number>`count(*)`.mapWith(Number),
              ultimo: sql<number | null>`max(${publications.episodeNumber})`,
            })
            .from(publications)
            .where(and(eq(publications.userId, userId), isNotNull(publications.seriesName)))
            .groupBy(publications.seriesName);
          const valor: ValorD15 = {
            series: linhas.map((l) => ({ nome: l.nome ?? '', episodios: num(l.episodios), ultimoEpisodio: l.ultimo == null ? null : num(l.ultimo) })),
          };
          return {
            estado: linhas.length ? 'com_dado' : 'zero',
            valor,
            fonte: 'publications.series_name · episode_number',
            coletadoEm: null,
            motivo: linhas.length ? 'múltiplo por episódio: na etapa 2' : '0 posts com série',
          };
        });

        return {
          geradoEm: agora.toISOString(),
          falhaGeral: null,
          ...fixos,
          a1,
          a2,
          erros,
          a3,
          a4,
          d3,
          d6,
          d7,
          d8,
          d9,
          d10,
          d11,
          d12,
          d13,
          d14,
          d15,
          posts,
        };
      },
      { accessMode: 'read only' },
    );
  } catch (erro) {
    console.error('[painel-dono] leitura falhou', erro instanceof Error ? erro.message : erro);
    return vazio('a leitura do banco falhou; tente recarregar');
  }
}
