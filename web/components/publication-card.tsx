'use client';

import React, { useState, useTransition, useOptimistic, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  PLATFORM_UNAVAILABLE_REASON,
  platformSupportsFormat,
  type Platform,
} from '@/lib/platforms';
import {
  Pencil, RefreshCw, Check, CheckCircle, AlertCircle,
  Calendar, Loader2, Trash2, Type,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { updateCaption, approvePublication, requestRegeneration, deletePublication } from '@/app/(dashboard)/actions';
import { TargetSummary } from '@/components/target-summary';
import { CarouselImagePreview } from '@/components/carousel-image-preview';
import { ImagePreview } from '@/components/image-preview';
import { VideoPreview } from '@/components/video-preview';
import { PublicationPreviewDialog } from '@/components/publication-preview-dialog';
import type { Publication, PublicationStatus } from '@/db/schema';

// Faz o parse seguro do JSON de slides (coluna text). Retorna [] em caso de
// null/JSON inválido/forma inesperada — fallback gracioso, nunca quebra o card.
function parseSlides(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  } catch {
    return [];
  }
}

// Parse seguro do JSON de mediaUrls (URLs R2 dos slides PNG do carrossel).
// Retorna [] em null/JSON inválido — fallback gracioso.
function parseUrls(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
  } catch {
    return [];
  }
}

// ============================================================
// HELPERS DE MAPEAMENTO (conforme UI-SPEC copywriting contract)
// ============================================================

const STATUS_LABEL: Record<PublicationStatus, string> = {
  draft: 'Rascunho',
  pending: 'Pendente',
  approved: 'Aprovado',
  publishing: 'Publicando...',
  published: 'Publicado',
  failed: 'Falhou',
  regenerating: 'Gerando...',
};

const STATUS_VARIANT: Record<PublicationStatus, 'secondary' | 'default' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  pending: 'secondary',
  approved: 'default',
  publishing: 'default',
  published: 'outline',
  failed: 'destructive',
  regenerating: 'secondary',
};

// W-36 — se um post ficar travado em 'regenerating' (run morto/timeout no
// motor), destrava o card depois disto pro usuário poder tentar de novo.
const REGEN_TIMEOUT_MS = 25 * 60 * 1000;

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
  text: 'Texto',
};

// B1 — o rótulo por estado de rede (TARGET_STATE_LABEL) mora agora em
// target-summary.tsx, junto do markup do resumo "Publicado em X de Y redes".

// M-63 — "dd/mm às HH:MM" em horário de Brasília, para exibir o agendamento
// (dia + hora, não só a data) na seção "Próximos" da timeline.
function formatScheduled(date: Date | string | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')} às ${get('hour')}:${get('minute')}`;
}

// ============================================================
// PROPS
// ============================================================

// P1.10 — resultado POR REDE de uma publicação (subconjunto de UI da tabela
// publication_targets do motor). Só os campos que o card renderiza.
export interface PublicationTargetSummary {
  platform: string;
  // B1 — 'processing' = estado gravado pelo motor como INCERTO (pode ter saído,
  // falhado ou o run pode ter morrido no meio); a UI rotula "em processamento".
  status: string; // 'pending' | 'processing' | 'published' | 'failed' | 'skipped'
  failureReason: string | null;
}

interface PublicationCardProps {
  publication: Publication;
  regenerationsUsed: number;
  regenerationLimit: number;
  /** v4.2 — plataformas com conexão ATIVA do usuário (ex.: ['instagram','threads']). */
  connectedPlatforms?: string[];
  /**
   * P1.10 — destinos por rede desta publicação (publication_targets). Quando a
   * publicação saiu em menos redes do que aprovou, o card mostra o resumo
   * "Publicado em X de Y redes" + o estado por rede (nunca degradar em silêncio).
   */
  targets?: PublicationTargetSummary[];
}

type CardMode = 'view' | 'edit' | 'regenerating';

interface OptimisticState {
  status: PublicationStatus;
  caption: string | null;
}

// ============================================================
// COMPONENTE PRINCIPAL
// ============================================================

export function PublicationCard({
  publication,
  regenerationsUsed,
  regenerationLimit,
  connectedPlatforms = ['instagram'],
  targets = [],
}: PublicationCardProps) {
  const router = useRouter();
  const [mode, setMode] = useState<CardMode>('view');
  const [editCaption, setEditCaption] = useState(publication.caption ?? '');
  const [editError, setEditError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [regenDialogOpen, setRegenDialogOpen] = useState(false);
  // v4.2 — seletor de plataformas na aprovação.
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  // M-157 — QUANDO publicar: false = horário agendado (default), true = agora.
  const [publishNow, setPublishNow] = useState(false);
  // W-38 — confirmação inline (2 cliques) do botão Excluir.
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  // B2 — semeia o seletor conforme o FORMATO: post de texto puro só existe no
  // Threads, então pré-marca 'threads' (quando conectado) em vez de 'instagram',
  // que sequer aceita 'text'. Demais formatos seguem com 'instagram' como padrão.
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<Platform>>(() => {
    if (publication.format === 'text' && connectedPlatforms.includes('threads')) {
      return new Set<Platform>(['threads']);
    }
    return new Set<Platform>(['instagram']);
  });
  const [isPending, startTransition] = useTransition();

  const [optimistic, updateOptimistic] = useOptimistic<OptimisticState, OptimisticState>(
    { status: publication.status as PublicationStatus, caption: publication.caption },
    (_currentState: OptimisticState, nextState: OptimisticState): OptimisticState => nextState
  );

  // Carrossel: parse seguro dos slides; só mostra o preview interativo se houver
  // ao menos 1 slide válido. Demais formatos mantêm a imagem estática.
  const carouselSlides = useMemo(
    () => (publication.format === 'carousel' ? parseSlides(publication.slides) : []),
    [publication.format, publication.slides],
  );
  const showCarouselPreview = carouselSlides.length > 0;

  // Imagens PNG REAIS dos slides (R2) — preview fiel ao que será publicado.
  const carouselImages = useMemo(
    () => (publication.format === 'carousel' ? parseUrls(publication.mediaUrls) : []),
    [publication.format, publication.mediaUrls],
  );

  // P1.10 — resumo dos destinos por rede: quantas saíram (published) do total
  // aprovado (Y). Só vira "ruído visível" quando published < total (alguma rede
  // ficou de fora); se todas saíram, o card mantém o visual atual (X===Y).
  const targetSummary = useMemo(() => {
    if (targets.length === 0) return null;
    const published = targets.filter((t) => t.status === 'published').length;
    const total = targets.length;
    // Só destaca quando NEM todas as redes saíram (senão não há surpresa a expor).
    if (published >= total) return null;
    return { published, total, list: targets };
  }, [targets]);

  const isAtLimit = regenerationLimit !== Infinity && regenerationsUsed >= regenerationLimit;
  const remaining = regenerationLimit === Infinity ? Infinity : regenerationLimit - regenerationsUsed;
  const isEditable = optimistic.status === 'draft' || optimistic.status === 'pending';
  // Texto puro (Threads) tem limite de 500 chars; demais formatos = 2200 (Instagram).
  const captionLimit = publication.format === 'text' ? 500 : 2200;

  // W-36 — estado de "gerando" DURÁVEL: vem do servidor (status='regenerating'),
  // não só do clique local — então sobrevive a F5 e some sozinho quando o motor
  // termina (status volta pra pending/approved). Guarda de timeout destrava um
  // post que ficou preso (run morto no motor).
  const regenStale =
    optimistic.status === 'regenerating' &&
    (!publication.updatedAt ||
      Date.now() - new Date(publication.updatedAt).getTime() > REGEN_TIMEOUT_MS);
  const isRegenerating =
    (mode === 'regenerating' || optimistic.status === 'regenerating') && !regenStale;
  // Status mostrado no badge (post preso → trata como 'pending' pra não mentir "Gerando").
  const displayStatus: PublicationStatus = regenStale ? 'pending' : optimistic.status;

  // Quando o motor termina (servidor deixa de ser 'regenerating'), volta o card
  // pro modo normal — o novo conteúdo já chega nas props pelo auto-refresh.
  useEffect(() => {
    if (mode === 'regenerating' && publication.status !== 'regenerating') {
      setMode('view');
    }
  }, [publication.status, mode]);

  // ---- EDIT MODE HANDLERS ----

  function handleEditClick() {
    setEditCaption(optimistic.caption ?? '');
    setEditError(null);
    setActionError(null);
    setMode('edit');
  }

  function handleEditCancel() {
    setMode('view');
    setEditError(null);
  }

  function handleEditSave() {
    const trimmed = editCaption.trim();
    if (!trimmed) {
      setEditError('A legenda não pode estar vazia');
      return;
    }
    if (trimmed.length > captionLimit) {
      setEditError(
        publication.format === 'text'
          ? 'Texto excede o limite de 500 caracteres do Threads'
          : 'Legenda excede o limite de 2200 caracteres do Instagram',
      );
      return;
    }

    setEditError(null);

    startTransition(async () => {
      updateOptimistic({ status: optimistic.status, caption: trimmed });
      setMode('view');
      const result = await updateCaption({ publicationId: publication.id, caption: trimmed });
      if (!result.success) {
        setMode('edit');
        setEditCaption(trimmed);
        setEditError(result.error);
        toast.error(result.error);
      } else {
        toast.success('Legenda atualizada.');
      }
    });
  }

  // ---- APPROVE HANDLER (v4.2: multiplataforma) ----

  function handleApprove(platforms: string[]) {
    setActionError(null);
    setApproveDialogOpen(false);
    startTransition(async () => {
      updateOptimistic({ status: 'approved', caption: optimistic.caption });
      // M-157 — repassa a escolha de QUANDO publicar (agenda × agora).
      const result = await approvePublication(publication.id, platforms, publishNow);
      if (!result.success) {
        setActionError(result.error);
        toast.error(result.error);
      } else {
        const labels = platforms
          .map((p) => PLATFORM_LABEL[p as Platform] ?? p)
          .join(', ');
        toast.success(
          publishNow
            ? `Aprovado para ${labels}! Publicando agora (~1-2 min).`
            : `Aprovado para ${labels}! Sai no horário agendado.`,
        );
        router.refresh();
      }
    });
  }

  function togglePlatform(p: Platform) {
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  /** Estado de cada rede no seletor: habilitada ou motivo do bloqueio. */
  function platformOptionState(p: Platform): { enabled: boolean; hint?: string } {
    if (!platformSupportsFormat(p, publication.format)) {
      return { enabled: false, hint: `não aceita ${FORMAT_LABEL[publication.format] ?? publication.format}` };
    }
    // M-163 — reel do RADAR (vídeo de terceiro; o crédito "Fonte original:"
    // é appendado deterministicamente pelo motor) NUNCA vai pro YouTube nem
    // pro TikTok (política M-143/M-139: risco de strike de direitos — o
    // motor já cria o post sem essas redes, e o modal deixava re-adicionar
    // à mão; pergunta do fundador 19/07: "se não vai, por que estava
    // disponível na caixa de seleção?"). Agora o modal explica.
    if (
      (p === 'youtube' || p === 'tiktok') &&
      publication.format === 'reel' &&
      (publication.caption ?? '').includes('Fonte original:')
    ) {
      return { enabled: false, hint: 'vídeo de terceiro — fora por segurança de direitos' };
    }
    // M-142 — connectedPlatforms é a fonte de verdade do que dá pra publicar:
    // inclui redes com conta real (ready) E redes via Zernio (tiktok/linkedin,
    // injetadas SÓ pro dono via ZERNIO_PLATFORMS no server). Uma rede
    // 'credential' presente aqui só pode ter vindo do Zernio → publica.
    const connected = connectedPlatforms.includes(p);
    if (PLATFORM_AUTOMATION[p] !== 'ready' && !connected) {
      return { enabled: false, hint: PLATFORM_UNAVAILABLE_REASON[p] ?? 'indisponível' };
    }
    if (!connected) {
      return { enabled: false, hint: 'conectar em Configurações' };
    }
    return { enabled: true };
  }

  // ---- REGENERATE HANDLER ----

  function handleRegenerateConfirm() {
    setRegenDialogOpen(false);
    setActionError(null);
    setMode('regenerating');
    startTransition(async () => {
      const result = await requestRegeneration(publication.id);
      if (!result.success) {
        setMode('view');
        setActionError(result.error);
        toast.error(result.error);
      } else {
        // W-36 — marca como 'regenerating' (placeholder durável); o motor
        // reescreve este mesmo post. mode fica 'regenerating' (sem piscar) e o
        // useEffect volta pro normal quando o servidor terminar.
        updateOptimistic({ status: 'regenerating', caption: optimistic.caption });
        toast.success('Regeneração iniciada — o post novo chega no lugar em alguns minutos.');
        router.refresh();
      }
    });
  }

  // ---- DELETE HANDLER (W-38) ----
  // 2 cliques (confirmação inline, sem dialog) pra evitar exclusão acidental.
  function handleDeleteClick() {
    if (!deleteConfirming) {
      setDeleteConfirming(true);
      return;
    }
    setDeleteConfirming(false);
    setActionError(null);
    startTransition(async () => {
      const result = await deletePublication(publication.id);
      if (!result.success) {
        setActionError(result.error);
        toast.error(result.error);
      } else {
        toast.success('Post excluído.');
        router.refresh();
      }
    });
  }

  // ============================================================
  // RENDER
  // ============================================================

  return (
    <TooltipProvider>
      <div className="rounded-lg border bg-card p-4 flex flex-col md:flex-row gap-4">

        {/* ---- ZONA DE MÍDIA / PREVIEW ---- */}
        {isRegenerating ? (
          <div className="w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden bg-muted">
            <Skeleton className="w-full h-full" />
          </div>
        ) : carouselImages.length > 0 ? (
          // Carrossel: slides PNG REAIS (R2) — WYSIWYG fiel + lightbox para
          // revisar todos os slides em tamanho grande antes de aprovar.
          <div className="w-full md:w-auto flex-shrink-0 flex justify-center">
            <CarouselImagePreview urls={carouselImages} slideCount={carouselSlides.length} />
          </div>
        ) : showCarouselPreview ? (
          // B5 — carrossel ainda SEM os PNGs renderizados (motor rasterizando).
          // O antigo preview HTML afirmava ser "o MESMO gerador do motor", mas
          // estava congelado pré-M-96 e SEM o slide de conversão que o motor
          // appenda condicionalmente — ou seja, mentia sobre o visual final.
          // Agora seguimos o padrão do reel: skeleton "renderizando" + os textos
          // dos slides como RASCUNHO, deixando claro que o visual final (e o
          // slide extra de conversão) é responsabilidade do motor.
          <div className="w-full h-auto md:w-[120px] flex-shrink-0 flex flex-col gap-1.5">
            <div className="w-full h-[120px] rounded-md overflow-hidden bg-muted relative">
              <Skeleton className="w-full h-full" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="text-[10px] text-muted-foreground text-center px-2 leading-tight">
                  Renderizando os slides…<br />(1-2 min)
                </span>
              </span>
            </div>
            <ol className="text-[10px] text-muted-foreground/90 leading-tight list-decimal pl-4 space-y-0.5">
              {carouselSlides.map((s, i) => (
                <li key={i} className="line-clamp-2">{s}</li>
              ))}
            </ol>
            <p className="text-[9px] text-muted-foreground/70 leading-tight">
              rascunho de texto — o visual final é renderizado pelo motor e inclui
              um slide extra de conversão quando aplicável
            </p>
          </div>
        ) : publication.format === 'reel' ? (
          // Reel: miniatura 9:16 clicável → lightbox estilo celular (VideoPreview)
          // assim que o VÍDEO está pronto (mediaUrl). O coverUrl é só o poster
          // OPCIONAL — sem ele o VideoPreview mostra o play sobre fundo neutro e
          // o vídeo real abre no lightbox. Antes a condição exigia coverUrl (que
          // o video-task nunca gera), então TODO reel renderizado ficava preso
          // em "Renderizando…" pra sempre. Só mostra o skeleton quando NÃO há
          // vídeo ainda (mediaUrl ausente = motor ainda renderizando de fato).
          publication.mediaUrl ? (
            <div className="flex-shrink-0 flex justify-center md:justify-start">
              <VideoPreview
                url={publication.mediaUrl}
                poster={publication.coverUrl}
              />
            </div>
          ) : (
            <div className="w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden bg-muted relative">
              <Skeleton className="w-full h-full" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="text-[10px] text-muted-foreground text-center px-2 leading-tight">
                  Renderizando o reel…<br />(1-2 min)
                </span>
              </span>
            </div>
          )
        ) : publication.format === 'text' ? (
          // Post de TEXTO PURO (Threads): sem mídia — indicador limpo. O texto em
          // si aparece na zona de conteúdo ao lado.
          <div className="w-full h-[120px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md border border-dashed bg-muted/40 flex flex-col items-center justify-center gap-1 text-muted-foreground">
            <Type className="size-6" />
            <span className="text-[10px] font-medium">Texto · Threads</span>
          </div>
        ) : (
          // W-40 — imagem única clicável (lightbox para ampliar antes de aprovar).
          <ImagePreview url={publication.mediaUrl} />
        )}

        {/* ---- ZONA DE CONTEÚDO ---- */}
        <div className="flex-1 min-w-0 flex flex-col gap-2">

          {/* Badge row */}
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={isRegenerating ? 'secondary' : STATUS_VARIANT[displayStatus]}>
              {isRegenerating ? 'Gerando...' : STATUS_LABEL[displayStatus]}
            </Badge>
            <Badge variant="outline">
              {FORMAT_LABEL[publication.format] ?? publication.format}
            </Badge>
            {/* M-114 #comment-to-DM — badge discreta quando o post tem funil de
                DM. O motor já setou a dm_keyword E appendou o convite na própria
                legenda (visível no preview acima); aqui o fundador SÓ vê, antes
                de aprovar, que aquele post entrega o link no direct. Sem lógica
                além da badge. */}
            {publication.dmKeyword && (
              <Tooltip>
                <TooltipTrigger>
                  <Badge variant="secondary" className="gap-1">
                    💬 DM automático: “{publication.dmKeyword}”
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>
                  Quem comentar “{publication.dmKeyword}” recebe o link no direct
                  automaticamente. O convite já está na legenda.
                </TooltipContent>
              </Tooltip>
            )}
          </div>

          {/* P2 (W-36) — regeneração TRAVADA (timeout > 25min): antes o card
              voltava a 'pending' sem explicação e o cliente não entendia por que
              o conteúdo não mudou. Agora avisa que a geração travou e reabilita
              a ação (o botão Regenerar reaparece no bloco de ações de pending). */}
          {regenStale && mode === 'view' && (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="size-4" />
              <AlertDescription>
                A regeneração travou (timeout). Tente novamente.
              </AlertDescription>
            </Alert>
          )}

          {/* ---- MODO EDIT ---- */}
          {mode === 'edit' ? (
            <>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Legenda</p>
                <Textarea
                  value={editCaption}
                  onChange={(e) => setEditCaption(e.target.value)}
                  className="min-h-[80px] resize-none text-sm"
                  autoFocus
                  aria-label="Editar legenda"
                />
                <p className={`text-xs text-right mt-1 ${editCaption.length > captionLimit ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {editCaption.length}/{captionLimit}
                </p>
                {editError && (
                  <p className="text-sm text-destructive mt-1">{editError}</p>
                )}
              </div>
              <div className="text-xs text-muted-foreground whitespace-pre-wrap">
                <span className="font-normal">Hashtags: </span>{publication.hashtags ?? ''}
              </div>
            </>
          ) : isRegenerating ? (
            <>
              <Skeleton className="h-4 w-3/4 rounded" />
              <Skeleton className="h-4 w-1/2 rounded" />
              <Skeleton className="h-3 w-2/3 rounded" />
            </>
          ) : (
            <>
              {/* Caption preview */}
              <p className="text-sm leading-relaxed line-clamp-3 whitespace-pre-wrap">
                {optimistic.caption ?? <span className="text-muted-foreground italic">Sem legenda</span>}
              </p>
              {/* Hashtags */}
              {publication.hashtags && (
                <p className="text-xs text-muted-foreground truncate">{publication.hashtags}</p>
              )}
              {/* Scheduled date */}
              {publication.scheduledFor && (
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="size-3" />
                  Agendado para {formatScheduled(publication.scheduledFor)}
                </p>
              )}
            </>
          )}

          {/* Error alert (actions) */}
          {actionError && mode !== 'edit' && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          )}

          {/* M-161 — VEREDITO DO EDITOR VISUAL visível no card PENDENTE.
              Caso real (19/07): dois posts com imagem incoerente (spa em post
              de Gemini/PDF; slide sem imagem) chegaram na fila SEM aviso — o
              fundador abriu o preview achando que o sistema tinha falhado,
              quando o Editor Visual JÁ tinha reprovado e segurado (por isso
              estavam pending). O diagnóstico existia em qualityNotes e ninguém
              mostrava. Âmbar (não vermelho): é conselho, o humano decide —
              regenerar (a crítica já sugere o fix) ou aprovar mesmo assim. */}
          {(displayStatus === 'pending' || displayStatus === 'draft') &&
            publication.qualityNotes &&
            publication.qualityNotes.includes('[Editor') &&
            mode === 'view' && (
              <div
                role="note"
                className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-xs leading-relaxed text-amber-200/90"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
                <span className="min-w-0 whitespace-pre-wrap break-words">
                  <strong className="font-medium">
                    Segurado pela revisão da IA:
                  </strong>{' '}
                  {publication.qualityNotes}
                  <span className="mt-1 block opacity-80">
                    Você decide — regenere pra tentar uma versão melhor, ou
                    aprove mesmo assim.
                  </span>
                </span>
              </div>
            )}

          {/* P1.9 (maior ROI da auditoria) — MOTIVO DA FALHA visível NO CARD.
              Antes o cliente só via o badge vermelho "Falhou" e descobria o
              porquê por email; agora o motivo completo (gravado pelo motor em
              failureReason, ex.: bloqueio por CTA desonesta, token inválido)
              aparece aqui, com o próximo passo. whitespace-pre-wrap preserva
              quebras de linha; não trunca — o card é o lugar de ver o texto
              inteiro. Só no modo view (não polui edição/regeneração). */}
          {displayStatus === 'failed' &&
            publication.failureReason &&
            mode === 'view' && (
              <Alert variant="destructive" role="alert">
                <AlertCircle className="size-4" />
                <AlertDescription className="whitespace-pre-wrap break-words">
                  {publication.failureReason}
                  {/* B3 — não expor "Reaprovar": um post 'failed' não tem fluxo
                      de reaprovação direta na UI. As ações reais são regenerar
                      (botão abaixo) ou excluir (rodapé). */}
                  <span className="mt-1 block text-xs opacity-80">
                    Regenere para tentar de novo, ou exclua o post.
                  </span>
                </AlertDescription>
              </Alert>
            )}

          {/* ---- ACTION ROW ---- */}
          {mode === 'edit' ? (
            <div className="flex items-center gap-2 mt-auto pt-2">
              <Button variant="outline" size="sm" onClick={handleEditCancel} disabled={isPending}>
                Cancelar
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={handleEditSave}
                disabled={isPending || editCaption.length > captionLimit}
              >
                {isPending ? (
                  <><Loader2 className="size-3 animate-spin mr-1" />Salvando...</>
                ) : (
                  <><Check className="size-3 mr-1" />Salvar</>
                )}
              </Button>
            </div>
          ) : isRegenerating ? (
            <div className="flex items-center gap-2 mt-auto pt-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Gerando um post novo no lugar deste — chega em alguns minutos.
            </div>
          ) : optimistic.status === 'approved' ? (
            <div className="mt-auto flex flex-col gap-2 pt-2">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle className="size-4" />
                {/* M-162b — RETRY PARCIAL VISÍVEL (caso real 19/07): Threads e
                    TikTok já tinham PUBLICADO e o Instagram estava em retry
                    transitório da Meta, mas o card dizia só "Aprovado" — o
                    fundador achou que NADA tinha saído. Com targets published,
                    o card conta a verdade e nomeia quem falta. */}
                {(() => {
                  const done = targets.filter((t) => t.status === 'published');
                  if (done.length === 0) return 'Aprovado para publicação';
                  const missing = targets
                    .filter((t) => t.status !== 'published')
                    .map(
                      (t) => PLATFORM_LABEL[t.platform as Platform] ?? t.platform,
                    );
                  return `Publicado em ${done.length} de ${targets.length} redes — tentando ${
                    missing.join(', ') || 'as demais'
                  } de novo automaticamente.`;
                })()}
              </div>
              {targets.some((t) => t.status === 'published') && (
                <TargetSummary
                  published={targets.filter((t) => t.status === 'published').length}
                  total={targets.length}
                  list={targets}
                />
              )}
              {/* M-63 — editar a legenda "com antecedência", antes do horário
                  agendado. O servidor (updateCaption) só valida posse, então
                  um aprovado-ainda-não-publicado pode ser ajustado. */}
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleEditClick}
                  disabled={isPending}
                >
                  <Pencil className="size-3 mr-1" />
                  Editar legenda
                </Button>
                {/* M-133 #prévia-exata — "Ver como vai sair" também no aprovado:
                    dá pra conferir a legenda final por rede ANTES do horário
                    agendado (e editar acima se algo desagradar). Só leitura. */}
                <PublicationPreviewDialog
                  publication={publication}
                  caption={optimistic.caption}
                  connectedPlatforms={connectedPlatforms}
                />
              </div>
            </div>
          ) : optimistic.status === 'publishing' ? (
            // Status transitório do motor (claim anti-duplicação): a publicação
            // foi reservada pelo publish-approved e está indo pras redes-alvo.
            // B7 — deriva as redes AINDA pendentes dos targets (o post pode ser
            // multi-rede); antes citava só o Instagram, mesmo quando o alvo era
            // Threads/YouTube. Fallback honesto quando não há targets.
            (() => {
              const pendingLabels = targets
                .filter((t) => t.status === 'pending' || t.status === 'processing')
                .map((t) => PLATFORM_LABEL[t.platform as Platform] ?? t.platform);
              const label =
                pendingLabels.length > 0
                  ? `Publicando no ${pendingLabels.join(', ')}...`
                  : 'Publicando nas suas redes...';
              return (
                <div className="flex items-center gap-2 text-sm text-muted-foreground mt-auto pt-2">
                  <Loader2 className="size-4 animate-spin" />
                  {label}
                </div>
              );
            })()
          ) : optimistic.status === 'published' ? (
            // P1.10 — post publicado: se saiu em MENOS redes do que aprovou,
            // mostra um bloco discreto "Publicado em X de Y redes" com o estado
            // por rede (nunca degradar em silêncio). Se saiu em todas (X===Y),
            // targetSummary é null e nada extra aparece — sem ruído.
            targetSummary ? (
              // B1 — markup extraído pra <TargetSummary> (reutilizado na timeline).
              <div className="mt-auto pt-2">
                <TargetSummary
                  published={targetSummary.published}
                  total={targetSummary.total}
                  list={targetSummary.list}
                />
              </div>
            ) : null
          ) : optimistic.status === 'failed' ? (
            // B3 — post 'failed': ação de recuperação real. O copy do alert
            // acima promete "regenere para tentar de novo, ou exclua" — então
            // aqui damos o botão Regenerar (reusa o mesmo dialog de confirmação,
            // que já avisa que consome 1 geração). O Excluir aparece no rodapé.
            <div className="mt-auto flex items-center gap-2 pt-2 flex-wrap">
              {isAtLimit ? (
                <Tooltip>
                  <TooltipTrigger>
                    <Button variant="outline" size="sm" disabled className="cursor-not-allowed">
                      <RefreshCw className="size-3 mr-1" />Regenerar
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Você atingiu o limite de gerações do seu plano. Faça upgrade para continuar.
                  </TooltipContent>
                </Tooltip>
              ) : (
                <AlertDialog open={regenDialogOpen} onOpenChange={setRegenDialogOpen}>
                  <AlertDialogTrigger onClick={() => setRegenDialogOpen(true)}>
                    <Button variant="outline" size="sm" disabled={isPending}>
                      <RefreshCw className="size-3 mr-1" />Regenerar
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Regenerar conteúdo?</AlertDialogTitle>
                      <AlertDialogDescription>
                        O conteúdo atual será descartado e um novo será gerado. Isso consome 1 geração do seu plano ({remaining === Infinity ? '∞' : remaining} restantes).
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction onClick={handleRegenerateConfirm}>Regenerar</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          ) : (
            // Estado view — draft ou pending
            <>
              {/* Plan counter */}
              <div className={`flex items-center gap-1 text-xs ${isAtLimit ? 'text-destructive' : 'text-muted-foreground'}`}>
                {isAtLimit ? (
                  <><AlertCircle className="size-3" />Limite de gerações atingido</>
                ) : regenerationLimit === Infinity ? (
                  <><RefreshCw className="size-3" />Gerações ilimitadas</>
                ) : (
                  <><RefreshCw className="size-3" />{regenerationsUsed}/{regenerationLimit} gerações usadas</>
                )}
              </div>

              <div className="flex items-center gap-2 mt-auto pt-2 flex-wrap">
                {/* Edit button */}
                {isEditable && (
                  <Button variant="outline" size="sm" onClick={handleEditClick}>
                    <Pencil className="size-3 mr-1" />Editar
                  </Button>
                )}

                {/* M-133 #prévia-exata — "Ver como vai sair" ANTES de aprovar:
                    mídia real + a legenda FINAL exata de cada rede (espelho do
                    dispatcher do motor). Botão discreto; não altera nada. */}
                <PublicationPreviewDialog
                  publication={publication}
                  caption={optimistic.caption}
                  connectedPlatforms={connectedPlatforms}
                />

                {/* Regenerate button */}
                {isAtLimit ? (
                  <Tooltip>
                    <TooltipTrigger>
                      <Button variant="outline" size="sm" disabled className="cursor-not-allowed">
                        <RefreshCw className="size-3 mr-1" />Regenerar
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      Você atingiu o limite de gerações do seu plano. Faça upgrade para continuar.
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <AlertDialog open={regenDialogOpen} onOpenChange={setRegenDialogOpen}>
                    <AlertDialogTrigger onClick={() => setRegenDialogOpen(true)}>
                      <Button variant="outline" size="sm" disabled={isPending}>
                        <RefreshCw className="size-3 mr-1" />Regenerar
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Regenerar conteúdo?</AlertDialogTitle>
                        <AlertDialogDescription>
                          O conteúdo atual será descartado e um novo será gerado. Isso consome 1 geração do seu plano ({remaining === Infinity ? '∞' : remaining} restantes).
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleRegenerateConfirm}>Regenerar</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}

                {/* Approve button (v4.2: abre o seletor de plataformas) */}
                <AlertDialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
                  <AlertDialogTrigger onClick={() => setApproveDialogOpen(true)}>
                    <Button variant="default" size="sm" disabled={isPending}>
                      {isPending ? (
                        <><Loader2 className="size-3 animate-spin mr-1" />Aprovando...</>
                      ) : (
                        <><Check className="size-3 mr-1" />Aprovar</>
                      )}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Publicar em quais redes?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Escolha uma ou várias. Redes bloqueadas mostram o motivo.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="grid gap-2 py-1">
                      {SUPPORTED_PLATFORMS.map((p) => {
                        const { enabled, hint } = platformOptionState(p);
                        const checked = selectedPlatforms.has(p) && enabled;
                        return (
                          <label
                            key={p}
                            className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm transition ${
                              enabled
                                ? 'cursor-pointer hover:bg-muted/50'
                                : 'opacity-55 cursor-not-allowed'
                            } ${checked ? 'border-primary bg-primary/5' : ''}`}
                          >
                            <input
                              type="checkbox"
                              className="size-4 accent-primary"
                              checked={checked}
                              disabled={!enabled}
                              onChange={() => togglePlatform(p)}
                            />
                            <span className="font-medium">{PLATFORM_LABEL[p]}</span>
                            {hint && (
                              <span className="ml-auto text-xs text-muted-foreground">
                                {hint}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                    {/* M-157 — QUANDO publicar: agenda (default, pico de
                        engajamento) ou AGORA (sai em ~1-2 min). */}
                    <div className="grid gap-2 border-t pt-3">
                      <p className="text-xs font-medium text-muted-foreground">
                        Quando publicar
                      </p>
                      <label
                        className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm transition cursor-pointer hover:bg-muted/50 ${
                          !publishNow ? 'border-primary bg-primary/5' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name="when-publish"
                          className="size-4 accent-primary"
                          checked={!publishNow}
                          onChange={() => setPublishNow(false)}
                        />
                        <span className="font-medium">No horário agendado</span>
                        <span className="ml-auto text-xs text-muted-foreground">
                          pico de engajamento (recomendado)
                        </span>
                      </label>
                      <label
                        className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm transition cursor-pointer hover:bg-muted/50 ${
                          publishNow ? 'border-primary bg-primary/5' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name="when-publish"
                          className="size-4 accent-primary"
                          checked={publishNow}
                          onChange={() => setPublishNow(true)}
                        />
                        <span className="font-medium">Publicar agora</span>
                        <span className="ml-auto text-xs text-muted-foreground">
                          sai em ~1-2 min
                        </span>
                      </label>
                    </div>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      {/* B2 — sem fallback silencioso pra ['instagram']: se o
                          usuário não escolheu nenhuma rede VÁLIDA (ou desmarcou
                          tudo), o botão fica desabilitado em vez de publicar num
                          lugar que ele não pediu. O servidor já valida o mesmo. */}
                      {(() => {
                        const chosen = SUPPORTED_PLATFORMS.filter(
                          (p) => selectedPlatforms.has(p) && platformOptionState(p).enabled,
                        );
                        return (
                          <AlertDialogAction
                            disabled={chosen.length === 0}
                            onClick={() => handleApprove(chosen)}
                          >
                            Aprovar e publicar
                          </AlertDialogAction>
                        );
                      })()}
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </>
          )}

          {/* W-38 — Excluir: sempre disponível, exceto durante geração/publicação
              ou se já publicado. 2 cliques confirmam (evita exclusão acidental). */}
          {!isRegenerating &&
            optimistic.status !== 'publishing' &&
            optimistic.status !== 'published' && (
              <div className="flex justify-end pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDeleteClick}
                  onBlur={() => setDeleteConfirming(false)}
                  disabled={isPending}
                  className={`h-7 px-2 text-xs hover:text-destructive ${
                    deleteConfirming ? 'text-destructive font-medium' : 'text-muted-foreground'
                  }`}
                >
                  <Trash2 className="size-3 mr-1" />
                  {deleteConfirming ? 'Confirmar exclusão?' : 'Excluir'}
                </Button>
              </div>
            )}
        </div>
      </div>
    </TooltipProvider>
  );
}
