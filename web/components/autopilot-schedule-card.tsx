'use client';

import { useState, useTransition } from 'react';
import {
  CalendarClock,
  Loader2,
  Save,
  Sparkles,
  Clock,
  MessageSquareText,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { updateAutopilotSchedule } from '@/app/(dashboard)/settings/actions';
import {
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  SUPPORTED_PLATFORMS,
  type Platform,
} from '@/lib/platforms';
// F6 (M-108) — módulo PURO (sem I/O), seguro num Client Component: só faz
// aritmética de horários pra mostrar os picos reais do nicho.
import { peakWindowLabels } from '@/lib/niche-windows';

// ============================================================
// v4.3 — AGENDA DO PILOTO AUTOMÁTICO
// Dias da semana + (picos automáticos com N posts/dia OU horários fixos) +
// redes-padrão. O motor GERA nestes horários e PUBLICA conforme o Modo de
// publicação (card acima): em aprovação manual, os posts esperam o OK do
// usuário; em piloto automático, publica sozinho. F5 (M-108): a copy não pode
// prometer publicação automática ignorando o modo (default = manual).
// ============================================================

const DAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

interface AutopilotScheduleCardProps {
  socialAccountId: string;
  /** F6 (M-108) — nicho da conta, pra resolver os picos reais no modo picos. */
  niche?: string | null;
  initial: {
    scheduleDays: number[]; // [] = todos os dias
    scheduleTimes: string[]; // [] = modo picos
    postsPerDay: number;
    defaultPlatforms: string[];
    /** M-60 — cadência do texto puro do Threads, em horas. 0 = desligado. */
    threadsTextIntervalHours: number;
  };
  /** plataformas com conexão ativa (habilita os checkboxes de rede). */
  connectedPlatforms: string[];
}

export function AutopilotScheduleCard({
  socialAccountId,
  niche,
  initial,
  connectedPlatforms,
}: AutopilotScheduleCardProps) {
  const [days, setDays] = useState<Set<number>>(() => new Set(initial.scheduleDays));
  const [mode, setMode] = useState<'peak' | 'fixed'>(
    initial.scheduleTimes.length > 0 ? 'fixed' : 'peak',
  );
  const [times, setTimes] = useState<string[]>(
    initial.scheduleTimes.length > 0 ? initial.scheduleTimes : ['09:00'],
  );
  const [postsPerDay, setPostsPerDay] = useState(initial.postsPerDay || 1);
  const [platforms, setPlatforms] = useState<Set<string>>(
    () => new Set(initial.defaultPlatforms),
  );
  const [threadsTextHours, setThreadsTextHours] = useState(
    initial.threadsTextIntervalHours ?? 0,
  );
  const [isPending, startTransition] = useTransition();

  function toggleDay(d: number) {
    setDays((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });
  }

  function togglePlatform(p: string) {
    setPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  function setTime(i: number, value: string) {
    setTimes((prev) => prev.map((t, idx) => (idx === i ? value : t)));
  }

  function handleSave() {
    startTransition(async () => {
      const result = await updateAutopilotSchedule({
        socialAccountId,
        scheduleDays: Array.from(days),
        mode,
        scheduleTimes: mode === 'fixed' ? times.filter(Boolean) : [],
        postsPerDay,
        defaultPlatforms: Array.from(platforms),
        threadsTextIntervalHours: threadsTextHours,
      });
      if (result.success) {
        // F5 (M-108) — toast honesto: a agenda define quando a IA GERA; a
        // publicação segue o Modo de publicação (em aprovação manual, espera OK).
        toast.success('Agenda salva — a IA gera neste plano e publica conforme o Modo de publicação.');
      } else {
        toast.error(result.error);
      }
    });
  }

  // M-143 — o seletor de redes-padrão inclui as 'ready' E as conectadas via
  // Zernio (tiktok/linkedin — presentes em connectedPlatforms só pro dono).
  // Uma rede 'credential' aqui só pode ter vindo do Zernio, então é publicável.
  const selectableNetworks = SUPPORTED_PLATFORMS.filter(
    (p) => PLATFORM_AUTOMATION[p] === 'ready' || connectedPlatforms.includes(p),
  );

  // F4 (M-108) — algum horário JÁ SALVO cai antes das 07:00? (legado gravado
  // antes do piso). Avisa que ele nunca publica — o cron planeja o dia às ~06:00.
  // Reage ao estado local `times` para sumir assim que o usuário corrige.
  const hasEarlyTime = times.filter(Boolean).some((t) => t < '07:00');

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="size-4" />
          Agenda do piloto automático
        </CardTitle>
        <CardDescription>
          A IA gera conteúdo nos dias, horários e redes abaixo e publica conforme
          o Modo de publicação. Em aprovação manual, os posts esperam o seu OK.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Dias da semana */}
        <div>
          <p className="mb-2 text-sm font-medium">Dias de publicação</p>
          <div className="flex flex-wrap gap-1.5">
            {DAY_LABELS.map((label, d) => {
              const active = days.size === 0 || days.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDay(d)}
                  aria-pressed={days.has(d)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:border-muted-foreground/50'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {days.size === 0
              ? 'Nenhum dia marcado = publica todos os dias.'
              : `${days.size} dia(s) por semana.`}
          </p>
        </div>

        {/* Total semanal derivado da agenda (somente-leitura) */}
        {(() => {
          const activeDays = days.size === 0 ? 7 : days.size;
          const weeklyTotal =
            mode === 'peak'
              ? postsPerDay * activeDays
              : times.filter(Boolean).length * activeDays;
          return (
            <p className="text-xs text-cyan-400/80 font-medium">
              ≈ {weeklyTotal} post{weeklyTotal !== 1 ? 's' : ''}/semana
              {days.size === 0 ? ' (todos os dias)' : ` (${activeDays} dia${activeDays !== 1 ? 's' : ''})`}
            </p>
          );
        })()}

        {/* Horários */}
        <div>
          <p className="mb-2 text-sm font-medium">Horários</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setMode('peak')}
              aria-pressed={mode === 'peak'}
              className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
                mode === 'peak'
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'hover:bg-muted/40'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <Sparkles className="size-4 text-primary" />
                Picos de audiência (automático)
              </span>
              <span className="text-xs text-muted-foreground">
                A IA escolhe os melhores horários do seu nicho.
              </span>
              {mode === 'peak' && (
                <span className="mt-1 flex items-center gap-2 text-xs">
                  Posts por dia:
                  {[1, 2, 3].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPostsPerDay(n);
                      }}
                      className={`rounded-md border px-2 py-0.5 ${
                        postsPerDay === n
                          ? 'border-primary bg-primary/10 font-semibold text-primary'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </span>
              )}
              {/* F6 (M-108) — picos REAIS do nicho (informativo, não promessa: a
                  1ª janela do dia pode ser pulada por lead time do planejamento). */}
              {mode === 'peak' && (
                <span className="mt-1 text-xs text-muted-foreground">
                  Picos do seu nicho:{' '}
                  <span className="font-medium text-foreground">
                    {peakWindowLabels(niche, postsPerDay).join(' · ')}
                  </span>
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setMode('fixed')}
              aria-pressed={mode === 'fixed'}
              className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
                mode === 'fixed'
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'hover:bg-muted/40'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <Clock className="size-4 text-primary" />
                Horários fixos (meus)
              </span>
              <span className="text-xs text-muted-foreground">
                Ex.: 09:00, 15:00 e 20:00 — até 3 por dia (Brasília).
              </span>
              {/* F4 (M-108) — o cron planeja o dia às ~06:00 BRT; horários antes
                  das 07:00 nunca chegam a publicar. */}
              <span className="text-xs text-muted-foreground">
                A partir das 07:00 — o robô planeja o dia às ~06:00 (Brasília).
              </span>
              {mode === 'fixed' && (
                <span
                  className="mt-1 flex items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {times.map((t, i) => (
                    <Input
                      key={i}
                      type="time"
                      value={t}
                      onChange={(e) => setTime(i, e.target.value)}
                      className="h-8 w-24 text-base md:text-xs"
                    />
                  ))}
                  {times.length < 3 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-2 text-xs"
                      onClick={() => setTimes((p) => [...p, '15:00'])}
                    >
                      + horário
                    </Button>
                  )}
                  {times.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs text-muted-foreground"
                      onClick={() => setTimes((p) => p.slice(0, -1))}
                    >
                      remover
                    </Button>
                  )}
                </span>
              )}
            </button>
          </div>
          {/* F4 (M-108) — aviso de horário legado antes das 07:00 (nunca publica). */}
          {mode === 'fixed' && hasEarlyTime && (
            <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-600 dark:text-amber-400">
              Horário antes das 07:00 não publica — o robô planeja o dia às ~06:00
              (Brasília). Ajuste para 07:00 ou mais tarde.
            </p>
          )}
        </div>

        {/* F6 (M-108) — variedade de formato (informativo). */}
        <p className="text-xs text-muted-foreground">
          O piloto automático alterna carrossel, imagem e reel (aprox. 1 reel a
          cada 3 posts) para variar o feed.
        </p>

        {/* Redes-padrão */}
        <div>
          <p className="mb-2 text-sm font-medium">Publicar automaticamente em</p>
          <div className="flex flex-wrap gap-2">
            {selectableNetworks.map((p: Platform) => {
              const connected = connectedPlatforms.includes(p);
              const checked = platforms.has(p) && connected;
              return (
                <label
                  key={p}
                  className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition ${
                    connected
                      ? 'cursor-pointer hover:bg-muted/40'
                      : 'opacity-50 cursor-not-allowed'
                  } ${checked ? 'border-primary bg-primary/5' : ''}`}
                >
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={checked}
                    disabled={!connected}
                    onChange={() => togglePlatform(p)}
                  />
                  {PLATFORM_LABEL[p]}
                  {!connected && (
                    <span className="text-[10px] text-muted-foreground">(conectar acima)</span>
                  )}
                </label>
              );
            })}
          </div>
        </div>

        {/* M-60 — Threads: texto puro (alta cadência), independente da agenda visual */}
        {connectedPlatforms.includes('threads') && (
          <div className="border-t pt-5">
            <p className="mb-1 flex items-center gap-2 text-sm font-medium">
              <MessageSquareText className="size-4 text-primary" />
              Threads — texto puro
            </p>
            <p className="mb-2 text-xs text-muted-foreground">
              Frases de impacto curtas (sem imagem), publicadas direto no Threads
              em alta cadência. Independente da agenda visual acima.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="threads-text-cadence" className="text-sm">
                Publicar a cada:
              </label>
              <select
                id="threads-text-cadence"
                value={threadsTextHours}
                onChange={(e) => setThreadsTextHours(Number(e.target.value))}
                className="h-8 rounded-md border bg-background px-2 text-base md:text-sm"
              >
                {/* F2 (M-108) — sentinela -1 = 'Desligado' de verdade (não cai no
                    fallback do env). 0 permanece = 'padrão do sistema'. */}
                <option value={-1}>Desligado</option>
                <option value={0}>Automático (padrão do sistema)</option>
                <option value={1}>1 hora</option>
                <option value={2}>2 horas</option>
                <option value={3}>3 horas</option>
                <option value={4}>4 horas</option>
                <option value={6}>6 horas</option>
                <option value={8}>8 horas</option>
                <option value={12}>12 horas</option>
                <option value={24}>24 horas</option>
              </select>
            </div>
            <p className="mt-1 text-xs font-medium text-cyan-400/80">
              {threadsTextHours > 0
                ? `≈ ${Math.round(24 / threadsTextHours)} post(s) de texto/dia no Threads.`
                : threadsTextHours === 0
                  ? 'Automático — segue o padrão do sistema (pode ficar desligado).'
                  : 'Desligado — nenhum post de texto puro.'}
            </p>
          </div>
        )}

        {/* M-199f — o botão salva TUDO deste card (dias, horários, redes e a
            cadência do Threads), mas vinha colado no bloco do Threads e
            parecia pertencer só a ele. Queixa real do fundador: marcou o
            Story, clicou aqui e ficou sem saber se tinha salvado a rede.
            Agora tem borda de separação e o texto diz o que está sendo
            gravado. */}
        <div className="flex flex-col gap-2 border-t pt-5">
          <p className="text-xs text-muted-foreground">
            Salva tudo desta seção: dias, horários, redes-padrão
            {connectedPlatforms.includes('threads')
              ? ' e a cadência do Threads'
              : ''}
            .
          </p>
          <Button onClick={handleSave} disabled={isPending} className="w-fit">
          {isPending ? (
            <>
              <Loader2 className="mr-2 size-4 animate-spin" />
              Salvando...
            </>
          ) : (
            <>
              <Save className="mr-2 size-4" />
              Salvar agenda e redes
            </>
          )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
