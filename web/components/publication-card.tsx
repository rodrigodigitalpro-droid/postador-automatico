'use client';

import React, { useState, useTransition, useOptimistic, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Pencil, RefreshCw, Check, CheckCircle, AlertCircle,
  ImageOff, Calendar, Loader2,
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
import { updateCaption, approvePublication, requestRegeneration } from '@/app/(dashboard)/actions';
import { CarouselPreview } from '@/components/carousel-preview';
import { CarouselImagePreview } from '@/components/carousel-image-preview';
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
};

const STATUS_VARIANT: Record<PublicationStatus, 'secondary' | 'default' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  pending: 'secondary',
  approved: 'default',
  publishing: 'default',
  published: 'outline',
  failed: 'destructive',
};

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
};

function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// ============================================================
// PROPS
// ============================================================

interface PublicationCardProps {
  publication: Publication;
  regenerationsUsed: number;
  regenerationLimit: number;
}

type CardMode = 'view' | 'edit' | 'regenerating';

interface OptimisticState {
  status: PublicationStatus;
  caption: string | null;
}

// ============================================================
// COMPONENTE PRINCIPAL
// ============================================================

export function PublicationCard({ publication, regenerationsUsed, regenerationLimit }: PublicationCardProps) {
  const router = useRouter();
  const [mode, setMode] = useState<CardMode>('view');
  const [editCaption, setEditCaption] = useState(publication.caption ?? '');
  const [editError, setEditError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [regenDialogOpen, setRegenDialogOpen] = useState(false);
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

  const isAtLimit = regenerationLimit !== Infinity && regenerationsUsed >= regenerationLimit;
  const remaining = regenerationLimit === Infinity ? Infinity : regenerationLimit - regenerationsUsed;
  const isEditable = optimistic.status === 'draft' || optimistic.status === 'pending';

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
    if (trimmed.length > 2200) {
      setEditError('Legenda excede o limite de 2200 caracteres do Instagram');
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

  // ---- APPROVE HANDLER ----

  function handleApprove() {
    setActionError(null);
    startTransition(async () => {
      updateOptimistic({ status: 'approved', caption: optimistic.caption });
      const result = await approvePublication(publication.id);
      if (!result.success) {
        setActionError(result.error);
        toast.error(result.error);
      } else {
        toast.success('Aprovado! Publica no próximo ciclo (até 10 min).');
        router.refresh();
      }
    });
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
        updateOptimistic({ status: 'pending', caption: optimistic.caption });
        setMode('view');
        toast.success('Regeneração iniciada — o novo conteúdo chega em alguns minutos.');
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
        {mode === 'regenerating' ? (
          <div className="w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden bg-muted">
            <Skeleton className="w-full h-full" />
          </div>
        ) : carouselImages.length > 0 ? (
          // Carrossel: slides PNG REAIS (R2) — WYSIWYG fiel + lightbox para
          // revisar todos os slides em tamanho grande antes de aprovar.
          <div className="w-full md:w-auto flex-shrink-0 flex justify-center">
            <CarouselImagePreview urls={carouselImages} />
          </div>
        ) : showCarouselPreview ? (
          // Fallback: WYSIWYG por texto (carrosséis ainda sem PNG renderizado).
          <div className="w-full md:w-auto flex-shrink-0 flex justify-center">
            <CarouselPreview
              slides={carouselSlides}
              kicker={FORMAT_LABEL[publication.format] ?? undefined}
              className="md:max-w-[160px]"
            />
          </div>
        ) : (
          <div className="w-full h-[160px] md:w-[120px] md:h-[120px] flex-shrink-0 rounded-md overflow-hidden bg-muted flex items-center justify-center flex-col gap-1">
            {publication.mediaUrl ? (
              <img
                src={publication.mediaUrl}
                className="w-full h-full object-cover"
                alt="Preview do conteúdo"
              />
            ) : (
              <>
                <ImageOff className="size-8 text-muted-foreground" />
                <span className="text-xs text-muted-foreground text-center">Sem imagem</span>
              </>
            )}
          </div>
        )}

        {/* ---- ZONA DE CONTEÚDO ---- */}
        <div className="flex-1 min-w-0 flex flex-col gap-2">

          {/* Badge row */}
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={mode === 'regenerating' ? 'secondary' : STATUS_VARIANT[optimistic.status as PublicationStatus]}>
              {mode === 'regenerating' ? 'Gerando...' : STATUS_LABEL[optimistic.status as PublicationStatus]}
            </Badge>
            <Badge variant="outline">
              {FORMAT_LABEL[publication.format] ?? publication.format}
            </Badge>
          </div>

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
                <p className={`text-xs text-right mt-1 ${editCaption.length > 2200 ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {editCaption.length}/2200
                </p>
                {editError && (
                  <p className="text-sm text-destructive mt-1">{editError}</p>
                )}
              </div>
              <div className="text-xs text-muted-foreground whitespace-pre-wrap">
                <span className="font-normal">Hashtags: </span>{publication.hashtags ?? ''}
              </div>
            </>
          ) : mode === 'regenerating' ? (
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
                  Agendado para {formatDate(publication.scheduledFor)}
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
                disabled={isPending || editCaption.length > 2200}
              >
                {isPending ? (
                  <><Loader2 className="size-3 animate-spin mr-1" />Salvando...</>
                ) : (
                  <><Check className="size-3 mr-1" />Salvar</>
                )}
              </Button>
            </div>
          ) : mode === 'regenerating' ? (
            <div className="flex items-center gap-2 mt-auto pt-2">
              <Button variant="outline" size="sm" disabled><Pencil className="size-3 mr-1" />Editar</Button>
              <Button variant="outline" size="sm" disabled><RefreshCw className="size-3 mr-1" />Regenerar</Button>
              <Button variant="default" size="sm" disabled><Check className="size-3 mr-1" />Aprovar</Button>
            </div>
          ) : optimistic.status === 'approved' ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground mt-auto pt-2">
              <CheckCircle className="size-4" />
              Aprovado para publicação
            </div>
          ) : optimistic.status === 'publishing' ? (
            // Status transitório do motor (claim anti-duplicação): a publicação
            // foi reservada pelo publish-approved e está indo pro Instagram.
            <div className="flex items-center gap-2 text-sm text-muted-foreground mt-auto pt-2">
              <Loader2 className="size-4 animate-spin" />
              Publicando no Instagram...
            </div>
          ) : optimistic.status === 'published' || optimistic.status === 'failed' ? null : (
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

                {/* Approve button */}
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleApprove}
                  disabled={isPending}
                >
                  {isPending ? (
                    <><Loader2 className="size-3 animate-spin mr-1" />Aprovando...</>
                  ) : (
                    <><Check className="size-3 mr-1" />Aprovar</>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}
