import { AlertCircle } from 'lucide-react';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import type { PublicationTargetSummary } from '@/components/publication-card';

// ============================================================
// TargetSummary (B1) — bloco discreto "Publicado em X de Y redes" com o
// estado POR REDE de uma publicação (publication_targets). Extraído do
// publication-card pra ser reutilizado TAMBÉM na lista compacta do passado
// (publication-timeline): posts multi-rede podem publicar parcialmente
// (status geral 'published' com um target 'failed'), então nunca degradar
// em silêncio — o cliente vê exatamente qual rede saiu e qual não.
//
// SEM hooks / SEM 'use client' de propósito: funciona dentro de Server
// Component (a timeline é server) sem virar client boundary desnecessário.
// ============================================================

// P1.10 — rótulo curto por estado de rede no resumo de destinos.
// 'processing' = o motor gravou este estado como INCERTO (a rede pode ter
// saído, falhado ou o run pode ter morrido no meio) — não afirmamos
// "enviando…" pra não mentir sobre um estado que pode estar morto (honestidade).
const TARGET_STATE_LABEL: Record<string, string> = {
  published: 'publicado',
  failed: 'falhou',
  skipped: 'pulado',
  pending: 'pendente',
  processing: 'em processamento',
};

export function TargetSummary({
  published,
  total,
  list,
}: {
  published: number;
  total: number;
  list: PublicationTargetSummary[];
}) {
  return (
    <details className="text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground [&::-webkit-details-marker]:hidden">
        <AlertCircle className="size-3.5 text-amber-500" />
        Publicado em {published} de {total} redes
        <span className="text-xs underline underline-offset-2">ver detalhes</span>
      </summary>
      <ul className="mt-2 space-y-1 border-l border-border/60 pl-3">
        {list.map((t) => {
          const ok = t.status === 'published';
          return (
            <li key={t.platform} className="text-xs">
              <span className="font-medium">
                {PLATFORM_LABEL[t.platform as Platform] ?? t.platform}
              </span>
              <span className={ok ? 'text-emerald-500' : 'text-muted-foreground'}>
                {' · '}
                {ok ? '✓ ' : ''}
                {TARGET_STATE_LABEL[t.status] ?? t.status}
              </span>
              {/* Motivo da rede que não saiu (ex.: "formato 'video' não
                  suportado no threads") — o cliente vê o porquê. */}
              {!ok && t.failureReason && (
                <span className="text-muted-foreground"> ({t.failureReason})</span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
