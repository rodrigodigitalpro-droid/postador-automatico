import {
  CheckCircle2,
  AlertTriangle,
  Clock3,
  Send,
  Activity,
} from 'lucide-react';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import type { Publication, PublicationStatus } from '@/db/schema';

// ============================================================
// ActivityFeed — "O que o Postador fez".
//
// Feedback do fundador: a automação roda sozinha e ele fica checando o perfil
// pra saber se postou. Este feed mostra, em linguagem humana, as últimas ~8
// ações do motor: publicou / falhou / agendado, em qual rede, a que horas e o
// título curto. Fecha o "fico no escuro" sem precisar abrir o Instagram.
// ============================================================

const MAX_ITEMS = 8;

/** Primeira plataforma-alvo de uma publicação (default instagram). */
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

/** Título curto a partir da legenda (1ª linha, ~48 chars). */
function shortTitle(caption: string | null | undefined): string {
  if (!caption) return 'post sem legenda';
  const firstLine = caption.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
  const clean = firstLine.replace(/\s+/g, ' ');
  return clean.length > 48 ? `${clean.slice(0, 47)}…` : clean || 'post sem legenda';
}

/** "HH:MM" BRT de um Date (ou "dd/mm HH:MM" se não for hoje). */
function formatWhen(date: Date | null): string {
  if (!date) return '';
  const now = new Date();
  const sameDayBrt =
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(date) ===
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(now);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    ...(sameDayBrt ? {} : { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

type FeedKind = 'published' | 'failed' | 'scheduled' | 'working';

const KIND_META: Record<
  FeedKind,
  { icon: typeof CheckCircle2; tint: string; verb: string }
> = {
  published: { icon: CheckCircle2, tint: 'text-emerald-400', verb: 'Publicou' },
  failed: { icon: AlertTriangle, tint: 'text-destructive', verb: 'Falhou' },
  scheduled: { icon: Clock3, tint: 'text-brand', verb: 'Agendou' },
  working: { icon: Send, tint: 'text-iris', verb: 'Preparando' },
};

function classify(status: PublicationStatus): FeedKind {
  switch (status) {
    case 'published':
      return 'published';
    case 'failed':
      return 'failed';
    case 'approved':
    case 'publishing':
      return 'scheduled';
    default:
      // draft / pending / regenerating → ainda sendo preparado
      return 'working';
  }
}

export function ActivityFeed({ publications }: { publications: Publication[] }) {
  // Mais recentes primeiro pelo timestamp mais relevante de cada item.
  const items = [...publications]
    .sort((a, b) => {
      const ta = (a.publishedAt ?? a.scheduledFor ?? a.createdAt)?.getTime?.() ?? 0;
      const tb = (b.publishedAt ?? b.scheduledFor ?? b.createdAt)?.getTime?.() ?? 0;
      return tb - ta;
    })
    .slice(0, MAX_ITEMS);

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 p-5">
      <div className="mb-3 flex items-center gap-2">
        <Activity className="size-4 text-iris" />
        <h3 className="font-heading text-base font-semibold">O que o Postador fez</h3>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <Activity className="size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">Ainda sem atividade</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            O primeiro post aparece aqui assim que o piloto automático rodar.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((pub) => {
            const kind = classify(pub.status as PublicationStatus);
            const meta = KIND_META[kind];
            const Icon = meta.icon;
            const platform = parsePrimaryPlatform(pub.targetPlatforms);
            const platformLabel = PLATFORM_LABEL[platform as Platform] ?? platform;
            const when = formatWhen(pub.publishedAt ?? pub.scheduledFor ?? pub.createdAt);
            const title = shortTitle(pub.caption);

            return (
              <li
                key={pub.id}
                className="flex items-start gap-3 rounded-lg border border-border/40 bg-background/40 px-3 py-2.5"
              >
                <Icon className={`mt-0.5 size-4 shrink-0 ${meta.tint}`} />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate">
                    <span className="font-semibold">
                      {kind === 'published' && `Publicou no ${platformLabel}`}
                      {kind === 'scheduled' && `Agendado para ${platformLabel}`}
                      {kind === 'failed' && 'Falha ao publicar'}
                      {kind === 'working' && 'Preparando um post'}
                    </span>
                    {when && <span className="text-muted-foreground"> · {when}</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {kind === 'failed' && pub.failureReason
                      ? pub.failureReason
                      : `“${title}”`}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
