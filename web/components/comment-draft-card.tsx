'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Check,
  ExternalLink,
  Heart,
  Loader2,
  MessageCircle,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { markCommentDraftUsed, dismissCommentDraft } from '@/app/(dashboard)/engajar/actions';
import type { CommentDraft } from '@/db/schema';

// ============================================================
// M-182 — CARD DA PAUTA DE COMENTÁRIOS (client component).
//
// Exibe um post-fonte em alta + rascunho editável de comentário.
// Fluxo de 1 clique: editar rascunho → "Copiar e abrir post"
//   1) Copia o texto EDITADO pro clipboard.
//   2) Marca como 'used' via server action (anti-IDOR no server).
//   3) Abre o post em nova aba — o fundador cola e comenta MANUALMENTE.
//
// REGRA DE PRODUTO (M-182): o Postador NUNCA comenta por ninguém.
// Esta tela é uma PAUTA, não um bot de comentários.
// ============================================================

/** Badge da rede com cor semântica. */
const PLATFORM_META: Record<
  string,
  { label: string; variant: 'secondary' | 'outline' }
> = {
  instagram: { label: 'Instagram', variant: 'secondary' },
  x: { label: 'X', variant: 'outline' },
};

/** Formata curtidas em formato compacto pt-BR (ex.: 12,4 mil). */
function formatCount(n: number): string {
  return new Intl.NumberFormat('pt-BR', {
    notation: 'compact',
    compactDisplay: 'long',
    maximumFractionDigits: 1,
  }).format(n);
}

/** Garante que só http(s) vira href (nunca javascript:/data: no target=_blank). */
function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

interface CommentDraftCardProps {
  draft: CommentDraft;
}

export function CommentDraftCard({ draft }: CommentDraftCardProps) {
  const router = useRouter();
  // Rascunho editável — inicializado com o texto do motor.
  const [text, setText] = useState(draft.commentDraft);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  // M-182 — re-sincroniza se a prop mudar (AutoRefresh pode trazer versão
  // revisada do motor antes de o usuário editar o campo). Nunca sobrescreve
  // texto que o usuário já digitou. Mesmo padrão do viral-candidate-card (M-162).
  useEffect(() => {
    const incoming = draft.commentDraft ?? '';
    // Só sincroniza se o campo ainda está no valor inicial (usuário não editou).
    if (incoming && text.trim() === '') setText(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.commentDraft]);

  // Contador de caracteres: comentário bom é curto. Sinalizamos acima de 200.
  const CHAR_WARNING = 200;
  const charCount = text.length;
  const charOver = charCount > CHAR_WARNING;

  const platform = PLATFORM_META[draft.sourcePlatform] ?? PLATFORM_META.instagram;
  const postLink = safeHref(draft.sourceUrl);

  /**
   * Fluxo de 1 clique da rotina diária:
   *  1) Copia o texto editado.
   *  2) Marca como usado (server action com ownership check).
   *  3) Abre o post em nova aba.
   */
  function handleCopyAndOpen() {
    const trimmed = text.trim();
    if (!trimmed) {
      toast.error('O rascunho está vazio — escreva algo antes de copiar.');
      return;
    }
    startTransition(async () => {
      // 1) Clipboard.
      try {
        await navigator.clipboard.writeText(trimmed);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
        toast.success('Copiado! Cole o comentário no post aberto.');
      } catch {
        toast.error('Não foi possível copiar. Selecione e copie manualmente.');
      }

      // 2) Marcar como usado (falha graciosa: não bloqueia o fluxo se der erro).
      const result = await markCommentDraftUsed(draft.id);
      if (!result.success) {
        // Só loga — o fundador já copiou, não faz sentido bloquear.
        console.warn('[engajar] markCommentDraftUsed falhou:', result.error);
      }

      // 3) Abre o post — feito APÓS o clipboard e o mark pra não bloquear popup.
      if (postLink) {
        window.open(postLink, '_blank', 'noopener,noreferrer');
      }

      router.refresh();
    });
  }

  function handleDismiss() {
    startTransition(async () => {
      const result = await dismissCommentDraft(draft.id);
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success('Dispensado.');
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      {/* ---- CABEÇALHO: autor + rede + métricas + link ---- */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Badge da rede */}
        <Badge variant={platform.variant} className="gap-1">
          <MessageCircle className="size-3" />
          {platform.label}
        </Badge>

        {/* @autor (se disponível) */}
        {draft.sourceAuthor && (
          <span className="text-sm font-medium text-foreground/80">
            {draft.sourceAuthor}
          </span>
        )}

        {/* Métricas do post-fonte */}
        {typeof draft.sourceLikes === 'number' && draft.sourceLikes > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Heart className="size-3" />
            {formatCount(draft.sourceLikes)}
          </span>
        )}
        {typeof draft.sourceComments === 'number' && draft.sourceComments > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <MessageCircle className="size-3" />
            {formatCount(draft.sourceComments)}
          </span>
        )}

        {/* Link "abrir post" — sempre no lado direito */}
        {postLink && (
          <a
            href={postLink}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3" />
            abrir post
          </a>
        )}
      </div>

      {/* ---- TRECHO DO POST ORIGINAL ---- */}
      {draft.sourceTitle && (
        <p className="line-clamp-2 text-sm text-muted-foreground leading-snug">
          {draft.sourceTitle}
        </p>
      )}

      {/* ---- RASCUNHO EDITÁVEL ---- */}
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">
          Rascunho do comentário (edite à vontade antes de copiar)
        </label>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Escreva um comentário que agrega…"
          className="min-h-[80px] resize-none text-base md:text-sm"
          disabled={isPending}
          aria-label="Rascunho do comentário"
        />
        {/* Contador: sinaliza quando passa de 200 chars (comentários longos perdem impacto). */}
        <p
          className={`mt-1 text-right text-xs ${
            charOver ? 'font-medium text-amber-400' : 'text-muted-foreground'
          }`}
        >
          {charCount}
          {charOver && ' — comentário longo (ideal: menos de 200 caracteres)'}
        </p>
      </div>

      {/* ---- AÇÕES ---- */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {/* Ação primária: copia + abre o post em 1 clique (fluxo da rotina). */}
        <Button
          variant="default"
          size="sm"
          onClick={handleCopyAndOpen}
          disabled={isPending}
        >
          {isPending ? (
            <>
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              Processando…
            </>
          ) : copied ? (
            <>
              <Check className="mr-1.5 size-3.5" />
              Copiado!
            </>
          ) : (
            <>
              <Check className="mr-1.5 size-3.5" />
              Copiar e abrir post
            </>
          )}
        </Button>

        {/* Dispensar — sempre disponível. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={handleDismiss}
          disabled={isPending}
          className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="mr-1 size-3" />
          Dispensar
        </Button>
      </div>
    </div>
  );
}
