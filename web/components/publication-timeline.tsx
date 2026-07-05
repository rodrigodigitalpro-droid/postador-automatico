import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  Zap,
  History,
  Inbox,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { PublicationCard, type PublicationTargetSummary } from '@/components/publication-card';
import { TargetSummary } from '@/components/target-summary';
import { GenerateNowButton } from '@/components/generate-now-button';
import { UploadVideoButton } from '@/components/upload-video-button';
import { CustomPostDialog } from '@/components/custom-post-dialog';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import type { Publication, PublicationStatus } from '@/db/schema';

// ============================================================
// PublicationTimeline (M-63) — "O que o Postador fez" reorganizado em
// PASSADO · PRESENTE · FUTURO. Substitui ActivityFeed + ContentQueue:
//   • Próximos (futuro): agendados / aguardando seu OK — editáveis e canceláveis
//     ANTES de publicar (reusa o PublicationCard, que já edita/aprova/exclui).
//   • Agora (presente): publicando agora OU saindo no próximo ciclo.
//   • Já publicado (passado): histórico recente + link pro histórico completo.
// Server Component: o "agora" é calculado uma vez no servidor (sem mismatch de
// hidratação); os cards é que são interativos (client).
// ============================================================

const PAST_LIMIT = 8;

interface PublicationTimelineProps {
  publications: Publication[];
  regenerationsUsed: number;
  regenerationLimit: number;
  hasNoSocialAccount: boolean;
  /** v4.2 — plataformas com conexão ativa (alimenta o seletor de aprovação). */
  connectedPlatforms?: string[];
  /**
   * P1.10 — destinos por rede indexados por publicationId (publication_targets).
   * Alimenta o resumo "Publicado em X de Y redes" no card publicado.
   */
  targetsByPublication?: Record<string, PublicationTargetSummary[]>;
}

type Bucket = 'future' | 'now' | 'past';

/** Em qual seção este post cai, dado o "agora" (ms). */
function bucketOf(p: Publication, nowMs: number): Bucket {
  const status = p.status as PublicationStatus;
  if (status === 'published' || status === 'failed') return 'past';
  if (status === 'publishing') return 'now';
  const sched = p.scheduledFor ? p.scheduledFor.getTime() : null;
  if (sched && sched > nowMs) return 'future'; // agendado pra depois
  // B4 — só 'approved' (e regenerating, que vira approved) realmente sai no
  // próximo ciclo. Posts 'pending'/'draft' ESPERAM o OK do usuário (modo gate
  // ou aprovação manual), então caem em 'Próximos' — cuja hint já diz
  // "aguardando seu OK". A hint de 'Agora' ("saindo agora ou no próximo ciclo,
  // até ~10 min") mentia pra posts que estão parados esperando aprovação.
  if (status === 'approved' || status === 'regenerating') return 'now';
  return 'future'; // pending/draft sem horário → aguardando aprovação
}

/** Timestamp mais relevante de um post (para ordenar o passado). */
function tsOf(p: Publication): number {
  return (p.publishedAt ?? p.scheduledFor ?? p.createdAt)?.getTime?.() ?? 0;
}

/** Primeira plataforma-alvo (default instagram). */
function parsePrimaryPlatform(raw: string | null | undefined): string {
  if (!raw) return 'instagram';
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') return parsed[0];
  } catch {
    /* fallback abaixo */
  }
  return 'instagram';
}

/** Título curto a partir da legenda (1ª linha, ~56 chars). */
function shortTitle(caption: string | null | undefined): string {
  if (!caption) return 'post sem legenda';
  const firstLine = caption.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
  const clean = firstLine.replace(/\s+/g, ' ');
  return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean || 'post sem legenda';
}

/** "HH:MM" BRT (ou "dd/mm HH:MM" se não for hoje). */
function formatWhen(date: Date | null): string {
  if (!date) return '';
  const now = new Date();
  const sameDay =
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(date) ===
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(now);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    ...(sameDay ? {} : { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function Section({
  icon: Icon,
  title,
  hint,
  count,
  children,
}: {
  icon: typeof CalendarClock;
  title: string;
  hint: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-iris" />
        <h3 className="font-heading text-base font-semibold">{title}</h3>
        {typeof count === 'number' && count > 0 && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {count}
          </span>
        )}
      </div>
      <p className="-mt-1 text-xs text-muted-foreground">{hint}</p>
      {children}
    </section>
  );
}

export function PublicationTimeline({
  publications,
  regenerationsUsed,
  regenerationLimit,
  hasNoSocialAccount,
  connectedPlatforms = ['instagram'],
  targetsByPublication = {},
}: PublicationTimelineProps) {
  if (hasNoSocialAccount) {
    return (
      <div className="flex flex-col items-center py-16">
        <Inbox className="size-12 text-muted-foreground" />
        <h3 className="mt-4 text-center text-lg font-bold">Nenhum conteúdo na fila</h3>
        <p className="mt-2 max-w-sm text-center text-sm text-muted-foreground">
          Conecte sua conta do Instagram para o Postador começar a gerar conteúdo.
        </p>
      </div>
    );
  }

  const nowMs = Date.now();
  const future: Publication[] = [];
  const present: Publication[] = [];
  const past: Publication[] = [];
  for (const p of publications) {
    const b = bucketOf(p, nowMs);
    if (b === 'future') future.push(p);
    else if (b === 'now') present.push(p);
    else past.push(p);
  }
  future.sort(
    (a, b) => (a.scheduledFor?.getTime() ?? 0) - (b.scheduledFor?.getTime() ?? 0),
  );
  present.sort((a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0));
  past.sort((a, b) => tsOf(b) - tsOf(a));
  const pastShown = past.slice(0, PAST_LIMIT);

  function renderCards(list: Publication[]) {
    return (
      <div className="space-y-4">
        {list.map((p) => (
          <PublicationCard
            key={p.id}
            publication={p}
            regenerationsUsed={regenerationsUsed}
            regenerationLimit={regenerationLimit}
            connectedPlatforms={connectedPlatforms}
            targets={targetsByPublication[p.id]}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Cabeçalho + ações (gerar agora / enviar vídeo) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Sua linha de conteúdo</h2>
          <p className="text-xs text-muted-foreground">
            Passado, presente e futuro do que o Postador faz por você.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <UploadVideoButton />
          {/* M-109 #post-sob-medida — "Post sob medida": o cliente dita o assunto
              e a IA monta o post (carrossel/texto) só com os fatos dele; entra na
              fila como pendente pra revisão. Ao lado de "Gerar conteúdo agora". */}
          <CustomPostDialog />
          <GenerateNowButton />
          {/* B8 — gerar um reel sob demanda: hoje é o reel ANIMADO v4 (narração +
              música + karaokê). Não há mais LMNT nem b-roll por cena no auto-reel. */}
          <GenerateNowButton
            forceFormat="video"
            label="Gerar reel agora"
            variant="outline"
          />
        </div>
      </div>

      {/* FUTURO — próximos passos */}
      <Section
        icon={CalendarClock}
        title="Próximos"
        count={future.length}
        hint="Agendados e aguardando seu OK. Edite a legenda ou cancele antes de publicar."
      >
        {future.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/60 bg-background/40 px-4 py-6 text-center text-sm text-muted-foreground">
            Nada agendado à frente — o piloto automático agenda os posts do dia
            automaticamente nos seus horários.
          </p>
        ) : (
          renderCards(future)
        )}
      </Section>

      {/* PRESENTE — o que está acontecendo agora */}
      {present.length > 0 && (
        <Section
          icon={Zap}
          title="Agora"
          count={present.length}
          hint="Saindo agora ou no próximo ciclo de publicação (até ~10 min)."
        >
          {renderCards(present)}
        </Section>
      )}

      {/* PASSADO — o que já saiu */}
      <Section
        icon={History}
        title="Já publicado"
        hint="O que o Postador já publicou (e falhas, com o motivo)."
      >
        {pastShown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/60 bg-background/40 px-4 py-6 text-center text-sm text-muted-foreground">
            Ainda nada publicado. O primeiro post aparece aqui assim que sair.
          </p>
        ) : (
          // B3a — misturamos card (failed) e linhas compactas (published) na
          // mesma coluna, então usamos <div> em vez de <ul>/<li> (HTML válido).
          <div className="space-y-2.5">
            {pastShown.map((p) => {
              const failed = p.status === 'failed';

              // B3a — post 'failed' ganha o CARD completo, que oferece as ações
              // reais de recuperação (Regenerar / Excluir) — a linha compacta só
              // mostrava o motivo, sem saída. Reusa targets do índice.
              if (failed) {
                return (
                  <PublicationCard
                    key={p.id}
                    publication={p}
                    regenerationsUsed={regenerationsUsed}
                    regenerationLimit={regenerationLimit}
                    connectedPlatforms={connectedPlatforms}
                    targets={targetsByPublication[p.id]}
                  />
                );
              }

              const platform = parsePrimaryPlatform(p.targetPlatforms);
              const platformLabel = PLATFORM_LABEL[platform as Platform] ?? platform;
              const when = formatWhen(p.publishedAt ?? p.scheduledFor ?? p.createdAt);
              const title = shortTitle(p.caption);

              // B1c — publicação parcial: o status geral é 'published' mesmo
              // quando UMA rede falhou (post multi-rede). Se há linhas de target
              // e nem todas saíram, troca o check verde + "Publicou no {rede}"
              // por um aviso âmbar "Publicado em X de Y redes" + o detalhamento
              // por rede (TargetSummary). Sem linhas (posts antigos) OU com tudo
              // publicado → mantém o visual verde atual (nada muda).
              const rows = targetsByPublication[p.id];
              const total = rows?.length ?? 0;
              const publishedCount = rows?.filter((t) => t.status === 'published').length ?? 0;
              const partial = total > 0 && publishedCount < total;

              return (
                <div
                  key={p.id}
                  className="flex items-start gap-3 rounded-lg border border-border/40 bg-background/40 px-3 py-2.5"
                >
                  {partial ? (
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
                  )}
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate">
                      <span className="font-semibold">
                        {partial
                          ? `Publicado em ${publishedCount} de ${total} redes`
                          : `Publicou no ${platformLabel}`}
                      </span>
                      {when && <span className="text-muted-foreground"> · {when}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{`“${title}”`}</p>
                    {partial && rows && (
                      <div className="mt-1.5">
                        <TargetSummary
                          published={publishedCount}
                          total={total}
                          list={rows}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <Link
          href="/history"
          className="inline-flex items-center gap-1 text-xs font-medium text-brand underline-offset-2 hover:underline"
        >
          Ver histórico completo
          <ArrowRight className="size-3" />
        </Link>
      </Section>
    </div>
  );
}
