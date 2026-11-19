'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Flame, MonitorPlay, Link2, ExternalLink, Loader2, Check, Trash2, AlertCircle,
  RefreshCw, Lightbulb,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import { Input } from '@/components/ui/input';
import { markAutoRefreshInFlight } from '@/components/auto-refresh';
import {
  buildViralReel,
  buildTweetPrint,
  dismissCandidate,
  addManualCandidate,
  scanRadarNow,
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
  // M-151 — post de TEXTO do X: vira post de IMAGEM (print do tweet + legenda).
  'x-text': { label: 'X · texto', icon: Link2, variant: 'secondary' },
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

// M-128 — o seletor de conta de destino foi REMOVIDO (regra do fundador:
// "sempre simplificar pro usuário"): o reel publica nas redes conectadas/
// padrão da conta, igual ao post diário — a âncora (Instagram ativo) é
// resolvida no server e o fan-out do publish cuida do resto.
interface ViralCandidateCardProps {
  candidate: ViralCandidate;
}

export function ViralCandidateCard({ candidate }: ViralCandidateCardProps) {
  const router = useRouter();
  const [phrase, setPhrase] = useState(candidate.suggestedPhrase ?? '');
  const [error, setError] = useState<string | null>(null);
  // Confirmação inline (2 cliques) do Descartar — evita descarte acidental.
  const [dismissConfirming, setDismissConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();

  // M-162 — a frase do enrich CHEGA DEPOIS do paste (10-40s) e o AutoRefresh
  // re-renderiza com a prop nova, mas useState NÃO re-inicializa: o campo
  // ficava vazio pra sempre até um F5 (caso real 19/07 — o fundador viu
  // "a IA não conseguiu sugerir" com a frase JÁ PRONTA no banco). Sincroniza
  // a prop→state SÓ quando o humano ainda não digitou nada (nunca sobrescreve
  // texto do usuário).
  useEffect(() => {
    const suggested = candidate.suggestedPhrase ?? '';
    if (suggested && phrase.trim() === '') setPhrase(suggested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate.suggestedPhrase]);

  const source = SOURCE_META[candidate.sourcePlatform] ?? SOURCE_META.manual;
  const SourceIcon = source.icon;
  const sourceLink = safeHref(candidate.sourceUrl);

  // M-151 — post de TEXTO do X: monta um POST DE IMAGEM (print), não reel.
  const isTextPost = candidate.sourcePlatform === 'x-text';
  // M-152 — YouTube agora monta SEM videoUrl (a task baixa o clipe via
  // yt-dlp na montagem). Manual (IG/TikTok) sem resolução segue travado.
  const canBuild =
    !isTextPost &&
    candidate.status === 'new' &&
    (Boolean(candidate.videoUrl) || candidate.sourcePlatform === 'youtube');
  const canBuildPrint = isTextPost && candidate.status === 'new';
  const isFailed = candidate.status === 'failed';

  // M-162 — estado "A IA está escrevendo" HONESTO: candidato COLADO (o enrich
  // só roda no paste — x/x-text/manual), recém-descoberto, ainda sem frase e
  // sem nota = o juiz provavelmente está trabalhando (10-45s; até ~2min sob
  // backoff de quota). Janela de 3min cobre o pior caso do withModelFallback;
  // passada a janela sem frase/nota, cai no fallback honesto ("não conseguiu
  // desta vez"). NUNCA mais afirmar fracasso enquanto o juiz trabalha.
  const ENRICH_WINDOW_MS = 3 * 60 * 1000;
  const isPastedSource = ['x', 'x-text', 'manual'].includes(
    candidate.sourcePlatform,
  );
  const isEnriching =
    isPastedSource &&
    candidate.status === 'new' &&
    !(candidate.suggestedPhrase ?? '').trim() &&
    !candidate.judgeNote &&
    Date.now() - new Date(candidate.discoveredAt).getTime() < ENRICH_WINDOW_MS;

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
    setError(null);
    startTransition(async () => {
      // M-128 — sem seletor de conta: o server resolve a âncora (Instagram
      // ativo) e o reel publica nas redes-padrão, igual ao post diário.
      const result = await buildViralReel(candidate.id, trimmed);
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

  // M-151 — montar POST DE PRINT (post de texto do X). O ângulo é OPCIONAL:
  // a IA escreve a legenda a partir do próprio texto do post.
  function handleBuildPrint() {
    const trimmed = phrase.trim();
    if (trimmed.length > PHRASE_MAX) {
      setError('O ângulo é muito longo (máx. 280 caracteres).');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await buildTweetPrint(
        candidate.id,
        trimmed.length > 0 ? trimmed : undefined,
      );
      if (!result.success) {
        setError(result.error);
        toast.error(result.error);
      } else {
        toast.success('Montando — o post entra na fila de aprovação em instantes.');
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
              loading="lazy"
              decoding="async"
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

          {/* M-159 — a IA SUGERE, você decide (regra do fundador: nunca recusar
              em silêncio). Quando o juiz não gerou frase, a opinião dele aparece
              aqui — e o humano pode discordar, escrever a frase e montar.
              Copy por formato (red-team): no x-text o ângulo é OPCIONAL e o
              botão nunca trava — instruir "escreva a frase" lá seria mentira;
              e o sufixo instrucional some quando o humano já digitou. */}
          {!isFailed && candidate.judgeNote && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-xs leading-relaxed text-amber-200/90"
            >
              <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
              <span className="min-w-0 break-words">
                <strong className="font-medium">Avaliação da IA:</strong>{' '}
                {candidate.judgeNote}{' '}
                {isTextPost
                  ? 'Você decide — pode montar o post mesmo assim (o ângulo é opcional).'
                  : phrase.trim().length === 0
                    ? 'Você decide — se quiser usar mesmo assim (ex.: como ímã de audiência), escreva a frase abaixo e monte.'
                    : 'Você decide — sua frase abaixo vale mais que a opinião da IA.'}
              </span>
            </div>
          )}

          {/* M-162 — enquanto o juiz trabalha (paste recente sem frase/nota),
              o card DIZ isso — nunca mais afirmar "não conseguiu" com a IA no
              meio do trabalho (o AutoRefresh troca este bloco pela frase). */}
          {!isFailed && isEnriching && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-md border border-iris/30 bg-iris/[0.06] px-3 py-2 text-xs text-muted-foreground"
            >
              <Loader2 className="size-3.5 shrink-0 animate-spin text-iris" />
              A IA está lendo o post e escrevendo a frase — ela aparece aqui
              sozinha em instantes.
            </div>
          )}

          {/* Frase de recontextualização EDITÁVEL (a IA sugere; o humano ajusta).
              Escondida em candidatos falhos — lá só cabe descartar. */}
          {!isFailed && (
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">
                {isTextPost
                  ? 'Ângulo da legenda (opcional — a IA escreve a partir do post)'
                  : 'Frase pro reel (recontextualização em PT-BR)'}
              </label>
              <Textarea
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder={
                  isTextPost
                    ? 'Opcional: qual ângulo a legenda deve tomar sobre este post…'
                    : 'Escreva a frase que aparece no reel recontextualizando o vídeo…'
                }
                className="min-h-[70px] resize-none text-sm"
                disabled={isPending}
                aria-label={
                  isTextPost ? 'Ângulo da legenda' : 'Frase de recontextualização'
                }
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
            {/* M-128 — SEM seletor de conta (regra do fundador: "sempre
                simplificar"): o reel publica nas redes conectadas/padrão da
                conta, igual ao post diário — o fan-out do publish resolve. */}
            {/* M-151 — post de TEXTO do X: monta um POST DE IMAGEM (print). */}
            {!isFailed && canBuildPrint && (
              <Button
                variant="default"
                size="sm"
                onClick={handleBuildPrint}
                disabled={isPending || phraseTooLong}
              >
                {isPending ? (
                  <><Loader2 className="mr-1 size-3 animate-spin" />Montando...</>
                ) : (
                  <><Check className="mr-1 size-3" />Montar post</>
                )}
              </Button>
            )}
            {!isFailed &&
              !isTextPost &&
              (canBuild ? (
                // M-158b — frase ausente/curta: o botão TRAVA e o hint diz o
                // porquê (caso real: "não consigo montar" — o campo estava
                // vazio porque a IA não gerou frase pra conteúdo fora do
                // nicho, e o botão ficava mudo).
                phraseTooShort || phraseTooLong ? (
                  <Tooltip>
                    <TooltipTrigger>
                      <Button variant="default" size="sm" disabled className="cursor-not-allowed">
                        <Check className="mr-1 size-3" />Montar reel
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {/* M-159 (red-team): sem nota, NÃO afirmar "fora do
                          nicho" — o juiz pode ter aprovado sem frase ou nem
                          ter rodado (429). M-162: com o juiz TRABALHANDO,
                          nunca afirmar fracasso. Copy neutra e honesta. */}
                      {phraseTooLong
                        ? 'A frase passou de 280 caracteres — encurte pra montar.'
                        : isEnriching
                          ? 'Aguarde uns segundos — a IA está escrevendo a frase (ela aparece sozinha). Se preferir, escreva a sua acima.'
                          : candidate.judgeNote
                            ? 'Escreva a frase de recontextualização acima (mín. 10 caracteres) — a IA deu a opinião dela no card, mas a decisão é sua.'
                            : 'Escreva a frase de recontextualização acima (mín. 10 caracteres) — a IA não conseguiu sugerir uma desta vez.'}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleBuild}
                  disabled={isPending}
                >
                  {isPending ? (
                    <><Loader2 className="mr-1 size-3 animate-spin" />Montando...</>
                  ) : (
                    <><Check className="mr-1 size-3" />Montar reel</>
                  )}
                </Button>
                )
              ) : (
                // Sem video_url e sem download automático (IG/TikTok): botão
                // travado com o PORQUÊ (honestidade).
                <Tooltip>
                  <TooltipTrigger>
                    <Button variant="default" size="sm" disabled className="cursor-not-allowed">
                      <Check className="mr-1 size-3" />Montar reel
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Instagram/TikTok ainda não têm download — o link fica parqueado pra referência.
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

// M-155 — VARREDURA SOB DEMANDA (pedido do fundador: "puxar no radar quando
// eu quiser, não ficar aguardando as 4 da manhã"). Dispara a mesma task do
// cron; o AutoRefresh da página traz os candidatos quando prontos (~1 min).
export function ScanNowButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [fired, setFired] = useState(false);

  function handleScan() {
    startTransition(async () => {
      const result = await scanRadarNow();
      if (!result.success) {
        toast.error(result.error);
      } else {
        setFired(true);
        toast.success(
          'Varredura disparada — os candidatos novos aparecem aqui em ~1 minuto.',
        );
        router.refresh();
        // W-60 — a varredura não deixa marcador no banco: acelera o AutoRefresh.
        markAutoRefreshInFlight();
      }
    });
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={handleScan}
      disabled={isPending || fired}
      className="shrink-0"
    >
      {isPending ? (
        <><Loader2 className="mr-1.5 size-3.5 animate-spin" />Disparando…</>
      ) : fired ? (
        <><Check className="mr-1.5 size-3.5" />Vasculhando…</>
      ) : (
        <><RefreshCw className="mr-1.5 size-3.5" />Vasculhar agora</>
      )}
    </Button>
  );
}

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
        // M-129 — o motor já está gerando a frase de recontextualização (o
        // AutoRefresh traz quando pronta); se a IA falhar, o campo fica vazio
        // e o humano escreve — por isso o toast diz "se demorar, escreva a sua".
        toast.success(
          result.resolved
            ? 'Vídeo do X resolvido — gerando a frase da notícia, ela aparece no card em instantes (se demorar, escreva a sua). 🎬'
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
