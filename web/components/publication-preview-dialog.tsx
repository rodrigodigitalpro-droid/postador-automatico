'use client';

import React, { useMemo, useState } from 'react';
import {
  Eye, X, Calendar, ChevronLeft, ChevronRight, Type, AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { VideoPreview } from '@/components/video-preview';
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  platformSupportsFormat,
  isPlatform,
  type Platform,
} from '@/lib/platforms';
import { previewCaptionForPlatform } from '@/lib/caption-preview';
import type { Publication } from '@/db/schema';

// ============================================================
// M-133 #prévia-exata — dialog "Ver como vai sair".
//
// O fundador quer ver a prévia EXATA antes de aprovar, pra não se surpreender
// com a postagem. O card já mostra a MÍDIA real (PNGs do R2 / MP4); o que
// faltava era a LEGENDA FINAL COMO CADA REDE RECEBE — a composição por rede
// vive no motor (src/publish/multi-publisher.ts) e o card só mostrava a
// caption crua sem hashtags. Este dialog junta as duas metades:
//   • mídia real (mesmos padrões de preview do card);
//   • uma aba por rede-alvo com a legenda EXATA via web/lib/caption-preview
//     (ESPELHO do dispatcher do motor — fidelidade absoluta, ZERO transformação
//     além da composição espelhada; a caption do banco JÁ inclui a linha de
//     funil DM/crédito quando existe).
// Prévia é LEITURA pura: nenhum dado muda aqui.
// Dialog inline (mesmo padrão do CustomPostDialog) — sem dependência extra.
// ============================================================

// Parse seguro do JSON de mediaUrls (mesma regra do parseUrls do
// publication-card): [] em null/JSON inválido — fallback gracioso.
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

// "dd/mm às HH:MM" em horário de Brasília — mesma regra M-63 do
// formatScheduled do publication-card (mantida igual pra prévia e card
// exibirem o MESMO horário).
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

/**
 * Redes cuja legenda a prévia mostra:
 *   • publicação APROVADA → targetPlatforms (JSON gravado na aprovação) —
 *     são as redes que o publicador VAI usar (confirmed).
 *   • ainda PENDENTE (targetPlatforms null/vazio) → as redes que o fundador
 *     PODE escolher na aprovação (publicador pronto + formato aceito +
 *     conta conectada) — rotuladas como "prováveis" pra não mentir.
 * Fallback final espelha o padrão do seletor de aprovação: 'threads' pra
 * texto puro (só o Threads aceita), 'instagram' pro resto (compat. do schema:
 * targetPlatforms null = ["instagram"]).
 */
function resolvePreviewPlatforms(
  publication: Publication,
  connectedPlatforms: string[],
): { platforms: Platform[]; confirmed: boolean } {
  const chosen = parseJsonStringArray(publication.targetPlatforms).filter(isPlatform);
  if (chosen.length > 0) return { platforms: chosen, confirmed: true };

  // M-142 — connectedPlatforms já inclui as redes via Zernio (tiktok/linkedin,
  // só pro dono): uma rede não-'ready' presente aqui veio do Zernio e publica.
  const candidates = SUPPORTED_PLATFORMS.filter(
    (p) =>
      (PLATFORM_AUTOMATION[p] === 'ready' || connectedPlatforms.includes(p)) &&
      platformSupportsFormat(p, publication.format) &&
      connectedPlatforms.includes(p),
  );
  if (candidates.length > 0) return { platforms: candidates, confirmed: false };
  return {
    platforms: [publication.format === 'text' ? 'threads' : 'instagram'],
    confirmed: false,
  };
}

// Parse seguro de um JSON array de strings (targetPlatforms).
function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

// Limites REAIS de cada campo nas redes (só pra informar a contagem — a
// composição espelhada já garante o teto do Threads/YouTube; no Instagram a
// contagem fica vermelha se caption+hashtags estourarem os 2200 da API).
const INSTAGRAM_CAPTION_MAX = 2200;
const THREADS_TEXT_MAX = 500;

interface PublicationPreviewDialogProps {
  publication: Publication;
  /**
   * Legenda ATUAL do card (otimista após edição) — a MESMA string que vai pro
   * banco e que o publicador do motor compõe. Fidelidade: prévia e card nunca
   * divergem entre si.
   */
  caption: string | null;
  /** Plataformas com conexão ativa (mesmo prop do card). */
  connectedPlatforms?: string[];
}

export function PublicationPreviewDialog({
  publication,
  caption,
  connectedPlatforms = ['instagram'],
}: PublicationPreviewDialogProps) {
  const [open, setOpen] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);

  // PNGs reais dos slides (R2) — a MESMA imagem que vai pra rede.
  const carouselImages = useMemo(
    () => (publication.format === 'carousel' ? parseUrls(publication.mediaUrls) : []),
    [publication.format, publication.mediaUrls],
  );

  const { platforms, confirmed } = useMemo(
    () => resolvePreviewPlatforms(publication, connectedPlatforms),
    [publication, connectedPlatforms],
  );

  const safeIdx = Math.min(Math.max(0, slideIdx), Math.max(0, carouselImages.length - 1));
  const prev = () => setSlideIdx((i) => Math.max(0, i - 1));
  const next = () => setSlideIdx((i) => Math.min(carouselImages.length - 1, i + 1));

  return (
    <>
      {/* Gatilho discreto — só abre a prévia, nunca muda estado da publicação. */}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setSlideIdx(0);
          setOpen(true);
        }}
        className="text-muted-foreground hover:text-foreground"
      >
        <Eye className="size-3 mr-1" />
        Prévia
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Prévia da publicação"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border bg-card p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabeçalho */}
            <div className="mb-1 flex items-center justify-between">
              <h3 className="font-heading text-base font-semibold">Ver como vai sair</h3>
              <button
                onClick={() => setOpen(false)}
                className="text-muted-foreground transition hover:text-foreground"
                aria-label="Fechar prévia"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="mb-4 text-xs text-muted-foreground">
              Mídia real + a legenda <strong>exata</strong> que cada rede recebe — a mesma
              composição que o motor usa ao publicar.
            </p>

            {/* ---- MÍDIA ---- */}
            <div className="mb-4 flex flex-col items-center gap-2">
              {publication.format === 'carousel' ? (
                carouselImages.length > 0 ? (
                  <>
                    {/* Slide a slide — mesmo padrão de navegação do lightbox
                        do CarouselImagePreview (setas + contador + pontos). */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={carouselImages[safeIdx]}
                      alt={`Slide ${safeIdx + 1} de ${carouselImages.length}`}
                      className="max-h-[40vh] w-auto rounded-lg border object-contain"
                    />
                    <div className="flex items-center gap-4">
                      <button
                        onClick={prev}
                        disabled={safeIdx === 0}
                        className="rounded-full p-1 hover:bg-muted disabled:opacity-30 transition"
                        aria-label="Slide anterior"
                      >
                        <ChevronLeft className="size-6" />
                      </button>
                      <span className="text-sm tabular-nums font-medium">
                        {safeIdx + 1} / {carouselImages.length}
                      </span>
                      <button
                        onClick={next}
                        disabled={safeIdx === carouselImages.length - 1}
                        className="rounded-full p-1 hover:bg-muted disabled:opacity-30 transition"
                        aria-label="Próximo slide"
                      >
                        <ChevronRight className="size-6" />
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Slides ainda renderizando no motor — a mídia aparece aqui quando os PNGs
                    ficarem prontos (1-2 min).
                  </p>
                )
              ) : publication.format === 'reel' ? (
                publication.mediaUrl ? (
                  // Reel: reusa o VideoPreview do card (miniatura 9:16 → player).
                  <VideoPreview url={publication.mediaUrl} poster={publication.coverUrl} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Renderizando o reel… a mídia aparece aqui quando o vídeo ficar pronto (1-2 min).
                  </p>
                )
              ) : publication.format === 'text' ? (
                <div className="flex items-center gap-2 rounded-md border border-dashed bg-muted/40 px-3 py-2 text-muted-foreground">
                  <Type className="size-4" />
                  <span className="text-xs font-medium">Post de texto puro — sem mídia</span>
                </div>
              ) : publication.mediaUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={publication.mediaUrl}
                  alt="Imagem do post"
                  className="max-h-[40vh] w-auto rounded-lg border object-contain"
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Gerando a imagem… a mídia aparece aqui quando ficar pronta.
                </p>
              )}
            </div>

            {/* ---- METADADOS ---- */}
            <div className="mb-4 flex flex-col gap-2">
              {publication.scheduledFor && (
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="size-3" />
                  Agendado para {formatScheduled(publication.scheduledFor)}
                </p>
              )}
              {/* Notas do quality gate / "[Editor visual]" — aviso discreto:
                  contexto de revisão, não bloqueio. */}
              {publication.qualityNotes && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                  <p className="mb-0.5 flex items-center gap-1 text-xs font-medium">
                    <AlertCircle className="size-3" />
                    Notas de qualidade
                  </p>
                  <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
                    {publication.qualityNotes}
                  </p>
                </div>
              )}
            </div>

            {/* ---- LEGENDA FINAL POR REDE ---- */}
            {!confirmed && (
              <p className="mb-2 text-[11px] text-muted-foreground">
                Redes prováveis (você confirma na aprovação) — a legenda de cada aba já é a
                final daquela rede.
              </p>
            )}
            <Tabs defaultValue={platforms[0]}>
              <TabsList className="flex-wrap h-auto">
                {platforms.map((p) => (
                  <TabsTrigger key={p} value={p}>
                    {PLATFORM_LABEL[p]}
                  </TabsTrigger>
                ))}
              </TabsList>
              {platforms.map((p) => {
                const preview = previewCaptionForPlatform(p, caption, publication.hashtags);
                return (
                  <TabsContent key={p} value={p} className="flex flex-col gap-2">
                    {preview === null ? (
                      // Rede escolhida sem publicador automático (não deveria
                      // acontecer — a aprovação bloqueia); honestidade > silêncio.
                      <p className="text-xs text-muted-foreground">
                        {PLATFORM_LABEL[p]} ainda não tem publicador automático — sem legenda a
                        exibir.
                      </p>
                    ) : preview.kind === 'youtube' ? (
                      <>
                        <div>
                          <p className="mb-1 text-xs text-muted-foreground">Título</p>
                          <div className="rounded-md border bg-muted/30 p-3">
                            <p className="whitespace-pre-wrap break-words text-sm">
                              {preview.title}
                            </p>
                          </div>
                          <p className="mt-1 text-right text-xs text-muted-foreground">
                            {preview.title.length} caracteres
                          </p>
                        </div>
                        <div>
                          <p className="mb-1 text-xs text-muted-foreground">Descrição</p>
                          <div className="rounded-md border bg-muted/30 p-3">
                            <p className="whitespace-pre-wrap break-words text-sm">
                              {preview.description}
                            </p>
                          </div>
                          <p className="mt-1 text-right text-xs text-muted-foreground">
                            {preview.description.length} caracteres
                          </p>
                        </div>
                      </>
                    ) : (
                      <div>
                        <p className="mb-1 text-xs text-muted-foreground">Legenda</p>
                        <div className="rounded-md border bg-muted/30 p-3">
                          {preview.text ? (
                            <p className="whitespace-pre-wrap break-words text-sm">
                              {preview.text}
                            </p>
                          ) : (
                            <p className="text-sm italic text-muted-foreground">Sem legenda</p>
                          )}
                        </div>
                        <p
                          className={`mt-1 text-right text-xs ${
                            p === 'instagram' && preview.text.length > INSTAGRAM_CAPTION_MAX
                              ? 'text-destructive'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {preview.text.length} caracteres
                          {p === 'instagram' && ` · limite ${INSTAGRAM_CAPTION_MAX}`}
                          {p === 'threads' && ` · teto ${THREADS_TEXT_MAX} já garantido`}
                        </p>
                      </div>
                    )}
                  </TabsContent>
                );
              })}
            </Tabs>
          </div>
        </div>
      )}
    </>
  );
}
