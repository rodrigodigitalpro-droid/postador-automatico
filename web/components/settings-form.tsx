'use client';

import { useState, useTransition } from 'react';
import { Loader2, Save, Trash2, Copy, Check, MessageCircle, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  updateAccountSettings,
  deleteMyAccount,
  setCommentDmEnabled,
} from '@/app/(dashboard)/settings/actions';
import { NICHE_SUGGESTIONS, hasTunedProfile } from '@/lib/niche-suggestions';

// ============================================================
// W-01 — formulário de configurações da conta (pós-onboarding)
// W-03 — zona de perigo: exclusão de conta e dados (LGPD)
// ============================================================

const TONS = [
  { value: 'formal', label: 'Formal e profissional' },
  { value: 'casual', label: 'Casual e conversacional' },
  { value: 'inspirador', label: 'Motivacional e inspirador' },
  { value: 'humoristico', label: 'Leve e bem-humorado' },
] as const;

const IDIOMAS = [
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en-US', label: 'Inglês (EUA)' },
  { value: 'es-ES', label: 'Espanhol' },
] as const;

// M-109 #controle-de-marca — voz do reel: 'padrão do sistema' (vazio) | masculina
// | feminina. Vazio grava null (o motor usa a voz padrão configurada pelo sistema).
const REEL_VOICES = [
  { value: '', label: 'Padrão do sistema' },
  { value: 'masculina', label: 'Masculina' },
  { value: 'feminina', label: 'Feminina' },
] as const;

interface SettingsFormProps {
  socialAccountId: string;
  username: string | null;
  initial: {
    nicho: string;
    tom: string;
    idioma: string;
    // M-109 #controle-de-marca — controles do conteúdo da própria marca.
    trendjackingEnabled: boolean;
    followSlideEnabled: boolean;
    reelVoice: string; // '' = padrão do sistema
    // M-119c #radar-no-piloto — reels do radar no piloto automático.
    radarAutopilotEnabled: boolean;
    // M-114 #comment-to-DM — opt-in do funil comentário→direct.
    commentDmEnabled: boolean;
  };
  // M-114 #controle-de-marca — URL pública da página de links (/links/{handle}),
  // já montada no server (null quando a conta ainda não tem username salvo).
  linkPageUrl: string | null;
  // M-117c — a conexão do IG já concedeu os escopos de mensagens? (calculado
  // no server pela idade do token). Controla o aviso amarelo de reconexão.
  dmScopesGranted?: boolean;
}

export function SettingsForm({
  socialAccountId,
  username,
  initial,
  linkPageUrl,
  dmScopesGranted = false,
}: SettingsFormProps) {
  const [nicho, setNicho] = useState(initial.nicho);
  const [tom, setTom] = useState(initial.tom);
  const [idioma, setIdioma] = useState(initial.idioma);
  // M-109 — controles do conteúdo da marca.
  const [trendjacking, setTrendjacking] = useState(initial.trendjackingEnabled);
  const [followSlide, setFollowSlide] = useState(initial.followSlideEnabled);
  const [reelVoice, setReelVoice] = useState(initial.reelVoice);
  // M-119c — reels do radar no piloto automático.
  const [radarAutopilot, setRadarAutopilot] = useState(
    initial.radarAutopilotEnabled,
  );
  const [isPending, startTransition] = useTransition();
  const [isDeleting, startDeleting] = useTransition();

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const result = await updateAccountSettings({
        socialAccountId,
        nicho,
        tom,
        idioma,
        // M-109 — controles do conteúdo da própria marca.
        trendjackingEnabled: trendjacking,
        followSlideEnabled: followSlide,
        reelVoice,
        // M-119c — reels do radar no piloto automático.
        radarAutopilotEnabled: radarAutopilot,
      });
      if (result.success) {
        toast.success('Configurações salvas — valem a partir da próxima geração.');
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleDelete() {
    startDeleting(async () => {
      const result = await deleteMyAccount();
      // Em sucesso a action redireciona; só chega aqui em erro.
      if (result && !result.success) {
        toast.error(result.error);
      }
    });
  }

  const selectClass =
    'w-full rounded-md border bg-background px-3 py-2 text-base md:text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Perfil de conteúdo</CardTitle>
          <CardDescription>
            {username ? `@${username} · ` : ''}Estes parâmetros guiam a geração
            diária. Mudanças valem a partir do próximo post.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4 max-w-xl">
            <div className="space-y-2">
              <Label htmlFor="nicho">Nicho</Label>
              {/* Combobox híbrido: datalist sugere os nichos conhecidos, mas o
                  campo segue TEXTO LIVRE (contrato F3/M-108 — qualquer nicho
                  gera conteúdo). autoComplete off tira o histórico do navegador
                  da frente das sugestões do app. */}
              <Input
                id="nicho"
                value={nicho}
                onChange={(e) => setNicho(e.target.value)}
                minLength={3}
                maxLength={200}
                required
                list="nicho-sugestoes"
                autoComplete="off"
              />
              <datalist id="nicho-sugestoes">
                {NICHE_SUGGESTIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">
                Quanto mais específico, melhor o conteúdo (ex.: “emagrecimento
                e vida saudável com chás naturais”).
              </p>
              {nicho.trim().length >= 3 &&
                (hasTunedProfile(nicho) ? (
                  <p className="text-xs text-emerald-500">
                    ✓ Nicho com perfil visual afinado: paleta de mídia, música e
                    horários sob medida.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Nicho fora da lista? Sem problema — o conteúdo sai 100% sob
                    medida pro seu tema; visual e música usam o perfil padrão.
                  </p>
                ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="tom">Tom de voz</Label>
                <select
                  id="tom"
                  className={selectClass}
                  value={tom}
                  onChange={(e) => setTom(e.target.value)}
                >
                  {TONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="idioma">Idioma do conteúdo</Label>
                <select
                  id="idioma"
                  className={selectClass}
                  value={idioma}
                  onChange={(e) => setIdioma(e.target.value)}
                >
                  {IDIOMAS.map((i) => (
                    <option key={i.value} value={i.value}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* M-109 #controle-de-marca — o cliente controla o conteúdo da própria
                marca: trendjacking on/off, slide de conversão on/off e voz do reel. */}
            <div className="space-y-4 rounded-lg border p-4">
              <ToggleRow
                id="trendjacking"
                label="Pegar carona em assuntos em alta"
                description="Seus posts pegam gancho em notícias do momento; desligue se sua marca pede conteúdo atemporal."
                checked={trendjacking}
                onChange={setTrendjacking}
              />
              <ToggleRow
                id="followSlide"
                label="Fechar carrosséis com convite pra seguir"
                description="Adiciona um último slide convidando a seguir o perfil no fim de cada carrossel."
                checked={followSlide}
                onChange={setFollowSlide}
              />
              {/* M-119c #radar-no-piloto — reels do radar no piloto automático. */}
              <ToggleRow
                id="radarAutopilot"
                label="Reels do radar no piloto automático"
                description="Quando o radar acha um vídeo viral do seu nicho com download disponível, o dia de reel usa ele (com crédito ao autor na legenda) em vez de gerar um reel do zero. Desligado, o radar fica só manual."
                checked={radarAutopilot}
                onChange={setRadarAutopilot}
              />
              <div className="space-y-2">
                <Label htmlFor="reelVoice">Voz dos reels</Label>
                <select
                  id="reelVoice"
                  className={selectClass}
                  value={reelVoice}
                  onChange={(e) => setReelVoice(e.target.value)}
                >
                  {REEL_VOICES.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  Voz da narração dos reels em vídeo. “Padrão do sistema” usa a voz
                  configurada por nós.
                </p>
              </div>
            </div>

            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                <>
                  <Save className="mr-2 size-4" />
                  Salvar configurações
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* M-114 #comment-to-DM — social selling: community manager IA + funil DM. */}
      <SocialSellingCard
        socialAccountId={socialAccountId}
        initialCommentDmEnabled={initial.commentDmEnabled}
        linkPageUrl={linkPageUrl}
        dmScopesGranted={dmScopesGranted}
      />

      {/* W-03 — zona de perigo (LGPD) */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-base text-destructive">
            Zona de perigo
          </CardTitle>
          <CardDescription>
            Excluir sua conta remove permanentemente todos os seus dados:
            conexões, publicações, estratégia, métricas e assinatura. Esta
            ação não pode ser desfeita.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={isDeleting}>
                {isDeleting ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Excluindo...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 size-4" />
                    Excluir minha conta e dados
                  </>
                )}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir conta permanentemente?</AlertDialogTitle>
                <AlertDialogDescription>
                  Todos os seus dados serão apagados e a assinatura cancelada.
                  Posts já publicados no Instagram permanecem na sua conta do
                  Instagram. Não há como desfazer.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Manter minha conta</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  Excluir tudo
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================
// M-109 #controle-de-marca — linha de toggle (switch acessível) reutilizada
// pelos controles on/off. Segue o padrão visual da casa (accent-primary, pills).
// ============================================================
interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ id, label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="cursor-pointer">
          {label}
        </Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          checked ? 'bg-primary' : 'bg-input'
        }`}
      >
        <span
          className={`inline-block size-5 transform rounded-full bg-background shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

// ============================================================
// M-114 #comment-to-DM — CARD DE SOCIAL SELLING.
//
// Reúne os recursos de venda social que dependem das permissões novas do
// Instagram (instagram_manage_comments + instagram_manage_messages):
//   (a) community manager IA (reply-comments) — INFORMATIVO: hoje o motor roda
//       pra toda conta ativa assim que a permissão de comentários existe; não há
//       toggle por conta (fora do contrato do M-114), então só descrevemos.
//   (b) comment-to-DM — TOGGLE real (social_accounts.comment_dm_enabled): liga o
//       funil que entrega o link no direct. Opt-in honesto: nasce desligado.
//   (c) URL pública da página de links (/links/{handle}) com botão copiar.
//   (d) aviso de reconexão quando o funil DM é ligado — a permissão de mensagens
//       só chega num novo OAuth; é honesto e acionável avisar isso.
//
// COPY 100% HONESTA: nunca prometemos o que a permissão ainda não concedeu. O
// painel não tem sinal do grant real da Meta, então tratamos "ligado" como
// "pendente de reconexão" até o cliente reconectar — daí o aviso persistente.
// ============================================================
interface SocialSellingCardProps {
  socialAccountId: string;
  initialCommentDmEnabled: boolean;
  linkPageUrl: string | null;
  // M-117c — conexão posterior aos escopos de mensagens (esconde o aviso).
  dmScopesGranted: boolean;
}

function SocialSellingCard({
  socialAccountId,
  initialCommentDmEnabled,
  linkPageUrl,
  dmScopesGranted,
}: SocialSellingCardProps) {
  const [commentDm, setCommentDm] = useState(initialCommentDmEnabled);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleToggleDm(next: boolean) {
    const previous = commentDm;
    setCommentDm(next); // otimista
    startTransition(async () => {
      const result = await setCommentDmEnabled({
        socialAccountId,
        enabled: next,
      });
      if (result.success) {
        toast.success(
          next
            ? dmScopesGranted
              ? 'Funil de DM ligado — ativo nos próximos posts com link.'
              : 'Funil de DM ligado — reconecte o Instagram pra conceder a permissão de mensagens.'
            : 'Funil de DM desligado.',
        );
      } else {
        setCommentDm(previous); // rollback
        toast.error(result.error);
      }
    });
  }

  async function handleCopyLink() {
    if (!linkPageUrl) return;
    try {
      await navigator.clipboard.writeText(linkPageUrl);
      setCopied(true);
      toast.success('Link copiado — cole na bio do Instagram.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Não foi possível copiar. Copie manualmente.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageCircle className="size-4 text-primary" />
          Social selling
        </CardTitle>
        <CardDescription>
          Transforme comentários em conversas no direct e leve as pessoas até os
          seus links — sem você levantar um dedo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* (a) Community manager IA — INFORMATIVO (sem toggle por conta). */}
        <div className="rounded-lg border p-4 space-y-1">
          <p className="text-sm font-medium">Responder comentários no tom da marca</p>
          <p className="text-xs text-muted-foreground">
            A IA responde os comentários dos seus posts na voz da sua marca. Fica
            ativo automaticamente assim que o Instagram concede a permissão de
            comentários — reconecte a conta se você conectou antes desta novidade.
          </p>
        </div>

        {/* (b) Funil comment-to-DM — TOGGLE real (opt-in). M-117b: copy em
            passos simples (feedback do fundador: "qualquer pessoa deve
            conseguir configurar"). */}
        <div className="rounded-lg border p-4 space-y-4">
          <ToggleRow
            id="commentDm"
            label="Entregar o link no direct de quem comentar"
            description="Quem comentar “LINK” nos seus posts recebe o link no direct, automaticamente."
            checked={commentDm}
            onChange={handleToggleDm}
          />
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>
              Todo post que tiver um link ganha o convite na legenda:{' '}
              <span className="text-foreground/80">
                💬 Comenta “LINK” que eu te mando o link no direct.
              </span>{' '}
              (posts sem link ficam sem convite — nada de promessa vazia)
            </li>
            <li>
              Alguém comenta LINK — vale minúscula, com acento ou no meio da
              frase.
            </li>
            <li>
              Em até 15 minutos o robô manda o link no direct e responde o
              comentário com “te chamei no direct 📩”. Cada post fica ativo por
              30 dias.
            </li>
          </ol>
          <p className="text-xs text-muted-foreground">
            Se desligar, só os posts novos saem sem o convite — convites já
            publicados continuam sendo atendidos (promessa feita é cumprida).
          </p>
          {/* (d) Aviso de reconexão — só quando o toggle está ligado E a conexão
              é ANTERIOR aos escopos de mensagens (M-117c: o aviso era fixo e
              continuava após reconectar — queixa real do fundador). */}
          {commentDm && !dmScopesGranted && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              <MessageCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Requer reconectar o Instagram uma vez pra conceder a permissão de
                mensagens. Até reconectar, o convite ainda não sai no direct.
              </span>
            </div>
          )}
          {commentDm && dmScopesGranted && (
            <p className="flex items-center gap-1.5 text-xs text-emerald-500">
              <Check className="size-3.5" /> Permissão de mensagens concedida —
              o funil está ativo nos próximos posts com link.
            </p>
          )}
          {isPending && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Salvando...
            </p>
          )}
        </div>

        {/* (c) URL pública da página de links + copiar. */}
        <div className="rounded-lg border p-4 space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Link2 className="size-4 text-primary" />
            Sua página de links pública
          </p>
          {linkPageUrl ? (
            <>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs">
                  {linkPageUrl}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyLink}
                  className="shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="mr-1 size-3.5" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1 size-3.5" />
                      Copiar
                    </>
                  )}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Cole na bio do Instagram. Ela junta seus posts e ofertas com link
                rastreado num só lugar — cada clique entra no seu funil.
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              Sua página de links aparece aqui assim que a conexão do Instagram
              trouxer o @ do seu perfil.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
