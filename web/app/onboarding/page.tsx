'use client';

import { useEffect, useState, useTransition } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, Plug } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  SUPPORTED_PLATFORMS,
  CONNECT_URL,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  DERIVED_FROM_INSTAGRAM,
} from '@/lib/platforms';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { completeOnboarding } from './actions';

// Mensagens exibidas conforme o resultado do fluxo OAuth (?ig=...).
const IG_MESSAGES: Record<string, { variant: 'default' | 'destructive'; text: string }> = {
  connected: { variant: 'default', text: 'Conta do Instagram conectada com sucesso!' },
  denied: { variant: 'destructive', text: 'Conexão cancelada. Você pode tentar novamente quando quiser.' },
  no_business_account: {
    variant: 'destructive',
    text: 'Nenhuma conta Instagram Business/Creator vinculada à sua página do Facebook foi encontrada.',
  },
  invalid_state: { variant: 'destructive', text: 'Sessão de conexão inválida ou expirada. Tente novamente.' },
  error: { variant: 'destructive', text: 'Não foi possível conectar sua conta. Tente novamente.' },
};

// W-56 — resultado do OAuth de Threads/YouTube (?conn=<rede>_<status>), que
// agora também volta ao wizard enquanto o onboarding não foi concluído.
const CONN_MESSAGES: Record<string, { variant: 'default' | 'destructive'; text: string }> = {
  threads_connected: { variant: 'default', text: 'Conta do Threads conectada com sucesso!' },
  threads_error: { variant: 'destructive', text: 'Não foi possível conectar o Threads. Tente novamente.' },
  threads_config: { variant: 'destructive', text: 'A conexão com o Threads ainda não está disponível. Tente mais tarde.' },
  youtube_connected: { variant: 'default', text: 'Canal do YouTube conectado com sucesso!' },
  youtube_error: { variant: 'destructive', text: 'Não foi possível conectar o YouTube. Tente novamente.' },
  youtube_config: { variant: 'destructive', text: 'A conexão com o YouTube ainda não está disponível. Tente mais tarde.' },
  youtube_no_refresh: {
    variant: 'destructive',
    text: 'O Google não liberou o acesso contínuo ao canal. Conecte de novo e aceite todas as permissões.',
  },
  youtube_no_channel: { variant: 'destructive', text: 'Nenhum canal do YouTube foi encontrado nesta conta Google.' },
};

// W-56 — redes que o passo 1 oferece: as 'ready' com fluxo OAuth PRÓPRIO
// (mesma fonte do ConnectionsCard). As derivadas do Instagram (Página do
// Facebook, Story) vêm junto com ele e não ganham botão separado.
const ONBOARDING_PLATFORMS = SUPPORTED_PLATFORMS.filter(
  (p) =>
    PLATFORM_AUTOMATION[p] === 'ready' &&
    !DERIVED_FROM_INSTAGRAM.includes(p) &&
    CONNECT_URL[p] !== undefined
);

type ConnectMessage = {
  variant: 'default' | 'destructive';
  text: string;
  connected: boolean;
};

// ──────────────────────────────────────────────────
// Dados estáticos dos selects
// ──────────────────────────────────────────────────

const NICHO_OPTIONS = [
  { value: 'saude_bem_estar', label: 'Saúde e Bem-Estar' },
  { value: 'fitness', label: 'Fitness e Musculação' },
  { value: 'alimentacao', label: 'Alimentação e Nutrição' },
  { value: 'estetica', label: 'Estética e Beleza' },
  { value: 'moda', label: 'Moda e Lifestyle' },
  { value: 'empreendedorismo', label: 'Empreendedorismo' },
  { value: 'marketing_digital', label: 'Marketing Digital' },
  { value: 'financas', label: 'Finanças Pessoais' },
  { value: 'educacao', label: 'Educação e Cursos' },
  { value: 'inteligência artificial', label: 'Inteligência Artificial' },
  { value: 'tecnologia', label: 'Tecnologia' },
  { value: 'fotografia', label: 'Fotografia' },
  { value: 'culinaria', label: 'Culinária' },
  { value: 'pets', label: 'Pets e Animais' },
  { value: 'viagens', label: 'Viagens' },
  { value: 'outro', label: 'Outro' },
] as const;

// M-68 — vocabulário ÚNICO de tom/idioma, igual ao do MOTOR
// (src/schemas/client-config.ts) e ao Settings. Antes o onboarding usava valores
// próprios (profissional/descontraido/... + en/es) que o motor NÃO reconhecia →
// normalizeTom/normalizeIdioma descartavam a escolha (tom virava 'inspirador',
// idioma virava 'pt-BR'). Agora a escolha do onboarding é respeitada de verdade.
const TOM_OPTIONS = [
  { value: 'formal', label: 'Formal e profissional' },
  { value: 'casual', label: 'Casual e conversacional' },
  { value: 'inspirador', label: 'Motivacional e inspirador' },
  { value: 'humoristico', label: 'Leve e bem-humorado' },
] as const;

const IDIOMA_OPTIONS = [
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en-US', label: 'Inglês (EUA)' },
  { value: 'es-ES', label: 'Espanhol' },
] as const;

const FREQUENCIA_OPTIONS = [
  { value: '1', label: '1 vez por semana' },
  { value: '2', label: '2 vezes por semana' },
  { value: '3', label: '3 vezes por semana' },
  { value: '5', label: '5 vezes por semana' },
  { value: '7', label: 'Todos os dias' },
] as const;

const TOTAL_STEPS = 4;

// ──────────────────────────────────────────────────
// Step Indicator
// ──────────────────────────────────────────────────

function StepIndicator({
  currentStep,
  totalSteps,
}: {
  currentStep: number;
  totalSteps: number;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground text-center">
        Passo {currentStep} de {totalSteps}
      </p>
      <div className="flex items-center justify-center gap-2">
        {Array.from({ length: totalSteps }, (_, i) => {
          const step = i + 1;
          const isActive = step === currentStep;
          const isCompleted = step < currentStep;
          return (
            <span
              key={step}
              className={[
                'size-2 rounded-full',
                isActive
                  ? 'bg-primary'
                  : isCompleted
                  ? 'bg-primary/40'
                  : 'bg-muted',
              ].join(' ')}
            />
          );
        })}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────
// Step components
// ──────────────────────────────────────────────────

function StepConectar({
  onSkip,
  message,
}: {
  onSkip: () => void;
  message: ConnectMessage | null;
}) {
  const isConnected = message?.connected ?? false;

  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <h2 className="text-2xl font-bold">Conectar suas redes</h2>
        <p className="text-sm text-muted-foreground">
          Conecte as contas onde o conteúdo será publicado automaticamente. Dá
          para conectar outras depois, nas configurações.
        </p>
      </div>

      {message && (
        <Alert variant={message.variant}>
          {isConnected && <CheckCircle2 className="h-4 w-4" />}
          <AlertDescription>{message.text}</AlertDescription>
        </Alert>
      )}

      {/* W-56 — antes só oferecia o Instagram; agora lista as redes prontas. */}
      <ul className="divide-y rounded-md border">
        {ONBOARDING_PLATFORMS.map((p) => (
          <li key={p} className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <span className="font-medium">{PLATFORM_LABEL[p]}</span>
            <a
              href={CONNECT_URL[p]}
              className="ml-auto inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline"
            >
              <Plug className="size-4" />
              Conectar
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        O Instagram precisa ser Business ou Creator. A Página do Facebook e o
        Story vêm junto com a conexão do Instagram.
      </p>

      <div className="space-y-3 pt-2">
        {isConnected && (
          <Button
            type="button"
            variant="default"
            size="lg"
            className="w-full"
            onClick={onSkip}
          >
            Continuar
            <ChevronRight className="ml-1 h-4 w-4" />
          </Button>
        )}
        {!isConnected && (
          <div className="text-center">
            <button
              type="button"
              onClick={onSkip}
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              Conectar depois
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function StepNicho({
  value,
  custom,
  onChange,
  onCustomChange,
}: {
  value: string;
  custom: string;
  onChange: (v: string | null) => void;
  onCustomChange: (v: string) => void;
}) {
  // F3 (M-108) — 'outro' revela um input de texto livre (mesmo contrato do
  // Settings: min 3 / max 200). O restante grava o LABEL humano no submit.
  const isOutro = value === 'outro';
  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <h2 className="text-2xl font-bold">Qual é o seu nicho?</h2>
        <p className="text-sm text-muted-foreground">
          Selecione o tema principal do seu perfil. Isso personaliza o conteúdo
          gerado.
        </p>
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full h-10">
          <SelectValue placeholder="Selecione seu nicho">
            {value ? (NICHO_OPTIONS.find((o) => o.value === value)?.label ?? value) : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {NICHO_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {isOutro && (
        <div className="space-y-1.5">
          <Input
            value={custom}
            onChange={(e) => onCustomChange(e.target.value)}
            placeholder="Descreva seu nicho (ex.: jardinagem urbana)"
            minLength={3}
            maxLength={200}
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            Quanto mais específico, melhor o conteúdo. Mínimo de 3 caracteres.
          </p>
        </div>
      )}
    </div>
  );
}

function StepTom({
  tom,
  idioma,
  onTomChange,
  onIdiomaChange,
}: {
  tom: string;
  idioma: string;
  onTomChange: (v: string | null) => void;
  onIdiomaChange: (v: string | null) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <h2 className="text-2xl font-bold">Tom de voz e idioma</h2>
        <p className="text-sm text-muted-foreground">
          Como você quer que o seu conteúdo soe para o público?
        </p>
      </div>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <label className="text-sm text-muted-foreground">Tom de voz</label>
          <Select value={tom} onValueChange={onTomChange}>
            <SelectTrigger className="w-full h-10">
              <SelectValue placeholder="Selecione o tom de voz">
                {tom ? (TOM_OPTIONS.find((o) => o.value === tom)?.label ?? tom) : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {TOM_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm text-muted-foreground">Idioma</label>
          <Select value={idioma} onValueChange={onIdiomaChange}>
            <SelectTrigger className="w-full h-10">
              <SelectValue placeholder="Selecione o idioma">
                {idioma ? (IDIOMA_OPTIONS.find((o) => o.value === idioma)?.label ?? idioma) : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {IDIOMA_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}

function StepFrequencia({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <h2 className="text-2xl font-bold">Frequência de publicação</h2>
        <p className="text-sm text-muted-foreground">
          Quantas vezes por semana você quer publicar?
        </p>
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full h-10">
          <SelectValue placeholder="Selecione a frequência">
            {value ? (FREQUENCIA_OPTIONS.find((o) => o.value === value)?.label ?? value) : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {FREQUENCIA_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ──────────────────────────────────────────────────
// Main Onboarding Page
// ──────────────────────────────────────────────────

export default function OnboardingPage() {
  const [step, setStep] = useState(1);
  const [isPending, startTransition] = useTransition();
  const [connectMessage, setConnectMessage] = useState<ConnectMessage | null>(null);

  // Lê o resultado do fluxo OAuth (?ig=... do Instagram; W-56: ?conn=... de
  // Threads/YouTube) após o redirect do callback.
  // Usa window.location para evitar a obrigatoriedade de <Suspense> do
  // useSearchParams em páginas client estáticas.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ig = params.get('ig');
    const conn = params.get('conn');
    if (ig && ig in IG_MESSAGES) {
      setConnectMessage({ ...IG_MESSAGES[ig], connected: ig === 'connected' });
    } else if (conn && conn in CONN_MESSAGES) {
      setConnectMessage({ ...CONN_MESSAGES[conn], connected: conn.endsWith('_connected') });
    }
  }, []);

  // Form state
  const [nicho, setNicho] = useState('');
  // F3 (M-108) — texto livre quando o usuário escolhe 'Outro'.
  const [nichoCustom, setNichoCustom] = useState('');
  const [tom, setTom] = useState('');
  const [idioma, setIdioma] = useState('pt-BR');
  const [frequencia, setFrequencia] = useState('3');

  // F3 (M-108) — o valor GRAVADO no banco: texto livre de 'Outro' (trim) ou o
  // LABEL humano do nicho selecionado ('Saúde e Bem-Estar'). O registro de nicho
  // do motor resolve por substring case-insensitive — labels casam melhor que
  // slugs. Nunca grava o slug cru ('saude_bem_estar').
  const resolvedNicho =
    nicho === 'outro'
      ? nichoCustom.trim()
      : NICHO_OPTIONS.find((o) => o.value === nicho)?.label ?? nicho;

  const isNextDisabled = () => {
    // F3 (M-108) — 'Outro' exige texto com >= 3 caracteres (contrato do Settings).
    if (step === 2 && (!nicho || (nicho === 'outro' && nichoCustom.trim().length < 3)))
      return true;
    if (step === 3 && (!tom || !idioma)) return true;
    if (step === 4 && !frequencia) return true;
    return false;
  };

  const handleNext = () => {
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
    } else {
      // Step 4: submit
      // W-56 — a action devolve { success:false, error } em vez de lançar;
      // no sucesso ela redireciona (sem retorno). O catch cobre falha de rede.
      startTransition(async () => {
        try {
          const result = await completeOnboarding({
            nicho: resolvedNicho,
            tom,
            idioma,
            frequencia: parseInt(frequencia, 10),
          });
          if (result && !result.success) toast.error(result.error);
        } catch {
          toast.error('Não foi possível salvar agora. Verifique sua conexão e tente de novo.');
        }
      });
    }
  };

  const handleBack = () => {
    if (step > 1) setStep((s) => s - 1);
  };

  // Step 1: conexões — skip advances to step 2
  const handleConnectSkip = () => setStep(2);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-lg space-y-8">
        {/* Step indicator */}
        <StepIndicator currentStep={step} totalSteps={TOTAL_STEPS} />

        {/* Step content */}
        <div className="space-y-6">
          {step === 1 && (
            <StepConectar onSkip={handleConnectSkip} message={connectMessage} />
          )}
          {step === 2 && (
            <StepNicho
              value={nicho}
              custom={nichoCustom}
              onChange={(v) => { if (v) setNicho(v); }}
              onCustomChange={setNichoCustom}
            />
          )}
          {step === 3 && (
            <StepTom
              tom={tom}
              idioma={idioma}
              onTomChange={(v) => { if (v) setTom(v); }}
              onIdiomaChange={(v) => { if (v) setIdioma(v); }}
            />
          )}
          {step === 4 && (
            <StepFrequencia
              value={frequencia}
              onChange={(v) => { if (v) setFrequencia(v); }}
            />
          )}
        </div>

        {/* Navigation buttons */}
        {step > 1 && (
          <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-between">
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full md:w-auto"
              onClick={handleBack}
              disabled={isPending}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Voltar
            </Button>
            <Button
              type="button"
              variant="default"
              size="lg"
              className="w-full md:w-auto"
              onClick={handleNext}
              disabled={isNextDisabled() || isPending}
            >
              {isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Salvando...
                </>
              ) : step === TOTAL_STEPS ? (
                'Ir para o Dashboard'
              ) : (
                <>
                  Próximo
                  <ChevronRight className="ml-1 h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
