'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Flame, MonitorPlay, Link2, ExternalLink, Loader2, Check, Trash2, AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  buildViralReel,
  dismissCandidate,
  addManualCandidate,
} from '@/app/(dashboard)/radar/actions';
import type { ViralCandidate } from '@/db/schema';

// ============================================================
// M-111 — CARD DO RADAR DE VIRAIS (client).
//
// A unidade de curadoria: thumbnail + título + autor + score + fonte linkada,
// a frase de recontextualização EDITÁVEL e as ações [Montar reel] / [Descartar].
//
// SEGURANÇA EDITORIAL: nada publica daqui. "Montar reel" só dispara a montagem;
// o resultado entra na fila do dashboard como 'pending' pra aprovação humana.
// Por isso o toast fala em "fila de aprovação", nunca em "publicar".
// ============================================================

// Rótulo + selo da fonte. 'reddit' e 'youtube' são as descobertas automáticas;
// 'manual' é o link colado pelo fundador.
const SOURCE_META: Record<
  string,
  { label: string; icon: typeof Flame; variant: 'secondary' | 'outline' | 'destructive' }
> = {
  reddit: { label: 'Reddit', icon: Flame, variant: 'secondary' },
  youtube: { label: 'YouTube', icon: MonitorPlay, variant: 'destructive' },
  manual: { label: 'Manual', icon: Link2, variant: 'outline' },
  // M-123 — link do X colado pelo fundador e resolvido na hora (vídeo pronto).
  x: { label: 'X', icon: Link2, variant: 'secondary' },
};

/**
 * Formata o score em pt-BR compacto: ⬆ 12,4 mil (Reddit/upvotes) ou 👁 1,2 mi
 * (YouTube e X/views). Abaixo de 1000 mostra o número cru. Sempre um sinal claro.
 */
function formatScore(score: number, platform: string): string {
  const prefix = platform === 'youtube' || platform === 'x' ? '👁' : '⬆';
  const compact = new Intl.NumberFormat('pt-BR', {
    notation: 'compact',
    compactDisplay: 'long',
    maximumFractionDigits: 1,
  }).format(score);
  return `${prefix} ${compact}`;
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

// M-111 #2 — conta ativa exibida no seletor de destino (shape serializável
// vindo do server component; só o que a UI precisa, nunca tokens).
export interface RadarAccount {
  id: string;
  platform: string;
  platformUsername: string | null;
}

/** Rótulo humano da conta: @handle quando existe, senão a plataforma. */
function accountLabel(account: RadarAccount): string {
  return account.platformUsername
    ? `@${account.platformUsername}`
    : account.platform;
}

interface ViralCandidateCardProps {
  candidate: ViralCandidate;
  accounts: RadarAccount[];
}

export function ViralCandidateCard({ candidate, accounts }: ViralCandidateCardProps) {
  const router = useRouter();
  const [phrase, setPhrase] = useState(candidate.suggestedPhrase ?? '');
  // M-111 #2 — destino do reel: o usuário escolhe entre as contas ativas
  // (default = a primeira, cobrindo o caso comum de conta única sem fricção).
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  // Confirmação inline (2 cliques) do Descartar — evita descarte acidental.
  const [dismissConfirming, setDismissConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();

  const source = SOURCE_META[candidate.sourcePlatform] ?? SOURCE_META.manual;
  const SourceIcon = source.icon;
  const sourceLink = safeHref(candidate.sourceUrl);

  // Sem video_url = não dá pra montar (YouTube: assista na fonte; download
  // automático chega depois). Manual sem resolução também cai aqui.
  const canBuild = Boolean(candidate.videoUrl) && candidate.status === 'new';
  const isFailed = candidate.status === 'failed';

  const PHRASE_MIN = 10;
  const PHRASE_MAX = 280;
  const phraseTooShort = phrase.trim().length < PHRASE_MIN;
  const phraseTooLong = phrase.length > PHRASE_MAX;

  function handleBuild() {
    const trimmed = phrase.trim();
    if (trimmed.length < PHRASE_MIN) {
      setError('Escreva uma frase de recontextualização (mín. 10 caracteres).');
      return;
    }
    if (trimmed.length > PHRASE_MAX) {
      setError('A frase é muito longa (máx. 280 caracteres).');
      return;
    }
    if (!accountId) {
      setError('Escolha a conta que vai receber o reel.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await buildViralReel(candidate.id, trimmed, accountId);
      if (!result.success) {
        setError(result.error);
        toast.error(result.error);
      } else {
        // HONESTIDADE: o reel entra na FILA DE APROVAÇÃO — nunca "vai publicar".
        toast.success('Montando — o reel entra na fila de aprovação em alguns minutos.');
        router.refresh();
      }
    });
  }

  function handleDismiss() {
    if (!dismissConfirming) {
      setDismissConfirming(true);
      return;
    }
    setDismissConfirming(false);
    setError(null);
    startTransition(async () => {
      const result = await dismissCandidate(candidate.id);
      if (!result.success) {
        setError(result.error);
        toast.error(result.error);
      } else {
        toast.success('Candidato descartado.');
        router.refresh();
      }
    });
  }

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 md:flex-row">
        {/* ---- THUMBNAIL (img com fallback) ---- */}
        <div className="relative h-[140px] w-full flex-shrink-0 overflow-hidden rounded-md bg-muted md:h-[120px] md:w-[160px]">
          {candidate.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={candidate.thumbnailUrl}
              alt=""
              className="h-full w-full object-cover"
              // Fallback gracioso: thumbnail fora do ar → esconde a img (o bloco
              // com o ícone da fonte fica de fundo). Nunca quebra o card.
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : null}
          {!candidate.thumbnailUrl && (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
              <SourceIcon className="size-8 opacity-40" />
            </div>
          )}
        </div>

        {/* ---- CONTEÚDO ---- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {/* Badges: fonte (linkada) + score */}
          <div className="flex flex-wrap items-center gap-2">
            {sourceLink ? (
              <a
                href={sourceLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex"
                title="Abrir a fonte em nova aba"
              >
                <Badge variant={source.variant} className="gap-1 [a]:hover:opacity-80">
                  <SourceIcon className="size-3" />
                  {source.label}
                  <ExternalLink className="size-3 opacity-70" />
                </Badge>
              </a>
            ) : (
              <Badge variant={source.variant} className="gap-1">
                <SourceIcon className="size-3" />
                {source.label}
              </Badge>
            )}
            {typeof candidate.score === 'number' && candidate.score > 0 && (
              <Badge variant="outline" className="tabular-nums">
                {formatScore(candidate.score, candidate.sourcePlatform)}
              </Badge>
            )}
          </div>

          {/* Título + autor */}
          <div className="min-w-0">
            <p className="line-clamp-2 text-sm font-medium leading-snug">
              {candidate.title ?? <span className="italic text-muted-foreground">Sem título</span>}
            </p>
            {candidate.author && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {candidate.author}
              </p>
            )}
          </div>

          {/* M-111 — candidato 'failed': mostra o motivo e só deixa Descartar
              (a mídia não resolveu; não há o que montar). */}
          {isFailed && candidate.failReason && (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="size-4" />
              <AlertDescription className="whitespace-pre-wrap break-words">
                {candidate.failReason}
              </AlertDescription>
            </Alert>
          )}

          {/* Frase de recontextualização EDITÁVEL (a IA sugere; o humano ajusta).
              Escondida em candidatos falhos — lá só cabe descartar. */}
          {!isFailed && (
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">
                Frase pro reel (recontextualização em PT-BR)
              </label>
              <Textarea
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder="Escreva a frase que aparece no reel recontextualizando o vídeo…"
                className="min-h-[70px] resize-none text-sm"
                disabled={isPending}
                aria-label="Frase de recontextualização"
              />
              <p
                className={`mt-1 text-right text-xs ${
                  phraseTooLong ? 'text-destructive' : 'text-muted-foreground'
                }`}
              >
                {phrase.length}/{PHRASE_MAX}
              </p>
            </div>
          )}

          {/* Erro de ação */}
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* ---- AÇÕES ---- */}
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
            {/* M-111 #2 — destino do reel: seletor de conta ativa. Sempre
                visível quando dá pra montar (mesmo com 1 conta — mostrar ONDE
                o reel entra na fila é parte da honestidade do fluxo). */}
            {!isFailed && canBuild && accounts.length > 0 && (
              <Select
                value={accountId}
                // Base UI pode emitir null (clear) — conta de destino é
                // obrigatória, então null vira no-op (mantém a seleção atual).
                onValueChange={(value) => {
                  if (value) setAccountId(value);
                }}
                disabled={isPending}
              >
                <SelectTrigger
                  className="h-8 w-auto min-w-[130px] text-xs"
                  aria-label="Conta que vai receber o reel"
                >
                  <SelectValue placeholder="Conta de destino" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {accountLabel(account)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {!isFailed &&
              (canBuild && accounts.length === 0 ? (
                // Sem conta ativa: não há fila pra onde mandar o reel. Botão
                // travado com o PORQUÊ — conectar a conta resolve.
                <Tooltip>
                  <TooltipTrigger>
                    <Button variant="default" size="sm" disabled className="cursor-not-allowed">
                      <Check className="mr-1 size-3" />Montar reel
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Conecte uma conta do Instagram primeiro.
                  </TooltipContent>
                </Tooltip>
              ) : canBuild ? (
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleBuild}
                  disabled={isPending || phraseTooShort || phraseTooLong || !accountId}
                >
                  {isPending ? (
                    <><Loader2 className="mr-1 size-3 animate-spin" />Montando...</>
                  ) : (
                    <><Check className="mr-1 size-3" />Montar reel</>
                  )}
                </Button>
              ) : (
                // Sem video_url: botão travado com o PORQUÊ (honestidade — o
                // YouTube ainda não baixa; o download automático chega depois).
                <Tooltip>
                  <TooltipTrigger>
                    <Button variant="default" size="sm" disabled className="cursor-not-allowed">
                      <Check className="mr-1 size-3" />Montar reel
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    YouTube: assista na fonte; download automático chega depois.
                  </TooltipContent>
                </Tooltip>
              ))}

            {/* Descartar: sempre disponível. 2 cliques confirmam. */}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDismiss}
              onBlur={() => setDismissConfirming(false)}
              disabled={isPending}
              className={`h-8 px-2 text-xs hover:text-destructive ${
                dismissConfirming ? 'font-medium text-destructive' : 'text-muted-foreground'
              }`}
            >
              <Trash2 className="mr-1 size-3" />
              {dismissConfirming ? 'Confirmar descarte?' : 'Descartar'}
            </Button>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

// ============================================================
// M-111 — ADICIONAR CANDIDATO MANUAL (client).
//
// O fundador cola um link que encontrou (IG/TikTok/etc.). O candidato entra
// como 'manual' SEM vídeo — o download automático de IG/TikTok fica FORA do v1,
// então o card criado nasce com "Montar reel" desabilitado até uma resolução
// futura preencher video_url. Colar o link só PARQUEIA a descoberta humana ao
// lado das automáticas.
// ============================================================

export function AddManualCandidateForm() {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Cole um link.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await addManualCandidate(trimmed);
      if (!result.success) {
        setError(result.error);
        toast.error(result.error);
      } else {
        setUrl('');
        // M-123 — link do X resolvido = vídeo pronto pra montar na hora.
        toast.success(
          result.resolved
            ? 'Vídeo do X resolvido — pronto pra montar o reel! 🎬'
            : 'Link adicionado ao radar (sem download automático pra essa rede — fica parqueado).',
        );
        router.refresh();
      }
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-2 rounded-lg border border-dashed bg-card/50 p-4 sm:flex-row sm:items-start"
    >
      <div className="flex-1">
        <Input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Cole um link do X (ou Instagram/TikTok) que você achou…"
          disabled={isPending}
          aria-label="Link do candidato manual"
          inputMode="url"
        />
        {error ? (
          <p className="mt-1 text-xs text-destructive">{error}</p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            Link do <strong className="text-foreground/80">X</strong>: o vídeo é
            baixado na hora e fica pronto pra montar (e entra no piloto
            automático do dia de reel). Instagram/TikTok ainda não têm download —
            o link fica parqueado pra referência.
          </p>
        )}
      </div>
      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? (
          <><Loader2 className="mr-1 size-3 animate-spin" />Adicionando...</>
        ) : (
          'Adicionar link'
        )}
      </Button>
    </form>
  );
}
