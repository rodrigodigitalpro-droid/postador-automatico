import {
  CheckCircle2,
  Sparkles,
  Clock,
  Eye,
  AlertTriangle,
  CalendarClock,
  Send,
  History,
  Share2,
  Shuffle,
} from 'lucide-react';
import { PLATFORM_LABEL, type Platform } from '@/lib/platforms';
import { peakWindowLabels, nextWindowLabel } from '@/lib/niche-windows';

// ============================================================
// ReadyStatusPanel — "Status da Automação" (evolução do W-31).
//
// Feedback do fundador: "a IA trabalha sozinha e não me informa nada; fico
// checando o perfil pra saber se postou". Este painel dá TRANSPARÊNCIA real:
//   - SELO honesto: "Automação LIGADA" só quando conta ativa + >=1 rede
//     conectada + agenda definida. Faltando algo, lista o que falta em vez de
//     fingir que está no ar.
//   - HORÁRIOS REAIS de pico do nicho (modo picos) ou os horários fixos do
//     usuário (modo fixos), em BRT.
//   - PRÓXIMA PUBLICAÇÃO viável + ÚLTIMA PUBLICAÇÃO real + REDES conectadas.
// ============================================================

// B6a — o produto publica em VÁRIAS redes (o alvo é definido na aprovação /
// nas redes conectadas), não só no Instagram. O copy fixo "no Instagram" mentia
// pra quem publica no Threads/YouTube — troca por "nas suas redes".
const MODE_INFO: Record<string, { label: string; desc: string; step3: string }> = {
  manual: {
    label: 'Aprovação manual',
    desc: 'cada post espera o seu OK antes de publicar',
    step3: 'Você revisa e aprova — e ele publica nas suas redes.',
  },
  gate: {
    label: 'Piloto com curadoria',
    desc: 'a IA publica sozinha os posts bons; os duvidosos esperam sua revisão',
    step3: 'A IA publica sozinha os posts acima da nota; os duvidosos esperam seu OK.',
  },
  auto: {
    label: 'Piloto automático total',
    desc: 'publica tudo automaticamente, sem revisão',
    step3: 'Ele publica tudo automaticamente nas suas redes.',
  },
};

/** Formata um Date para "dd/mm HH:MM" em horário de Brasília. */
function formatBrtDateTime(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function ReadyStatusPanel({
  mode,
  postsPerDay,
  scheduleDays,
  scheduleTimes,
  niche,
  connectedPlatforms,
  hasPublications,
  lastPublishedAt,
  lastPublishedPlatform,
}: {
  mode: string;
  postsPerDay: number;
  scheduleDays: number[];
  /** Horários FIXOS do usuário ("HH:MM" BRT). Vazio = modo picos do nicho. */
  scheduleTimes: string[];
  /** Nicho da conta — define as janelas de pico no modo picos. */
  niche: string | null;
  /** Plataformas com conexão ativa (ex.: ['instagram','threads']). */
  connectedPlatforms: string[];
  hasPublications: boolean;
  /** publishedAt mais recente das publicações publicadas (ou null). */
  lastPublishedAt: Date | null;
  /** Plataforma da última publicação publicada (ou null). */
  lastPublishedPlatform: string | null;
}) {
  const info = MODE_INFO[mode] ?? MODE_INFO.manual;
  const activeDays = scheduleDays.length === 0 ? 7 : scheduleDays.length;
  const weeklyPosts = postsPerDay * activeDays;
  const diasLabel = activeDays === 7 ? 'todos os dias' : `${activeDays} dia${activeDays !== 1 ? 's' : ''}/semana`;

  // ── SELO: o que falta para a automação estar LIGADA ───────────────────────
  const usePeak = scheduleTimes.length === 0;
  const hasSchedule = usePeak ? postsPerDay > 0 : scheduleTimes.length > 0;
  const hasNetwork = connectedPlatforms.length > 0;
  const missing: string[] = [];
  if (!hasNetwork) missing.push('Conecte uma rede pra começar a publicar');
  if (!hasSchedule) missing.push('Defina a agenda do piloto automático');
  // B6d — sem nicho a IA não tem tema/janelas de pico; a geração fica sem norte.
  // Entra como pendência do selo (a automação não deve fingir estar "LIGADA").
  if (!niche) missing.push('Defina seu nicho em Configurações');
  const isOn = hasNetwork && hasSchedule && Boolean(niche);

  // ── HORÁRIOS REAIS ────────────────────────────────────────────────────────
  // Modo picos → primeiras `postsPerDay` janelas do nicho; fixos → os do usuário.
  const peakLabels = usePeak ? peakWindowLabels(niche, postsPerDay) : scheduleTimes;
  const timesLabel = peakLabels.join(' · ');

  // B6e — o cron de planejamento roda ~06:00 BRT, então um horário fixo ANTES
  // das 07:00 nunca dispara naquele dia (o post do dia ainda nem foi planejado).
  // Filtramos esses horários do cálculo de "próximo post" e avisamos o usuário
  // (em vez de prometer uma publicação que nunca acontece — honestidade).
  const MIN_FIXED_TIME = '07:00';
  const earlyFixedTimes = usePeak
    ? []
    : [...scheduleTimes].filter((t) => t < MIN_FIXED_TIME).sort();
  const hasEarlyFixedTimes = earlyFixedTimes.length > 0;

  // ── PRÓXIMA PUBLICAÇÃO ─────────────────────────────────────────────────────
  let nextLabel: string | null = null;
  if (isOn) {
    if (usePeak) {
      const next = nextWindowLabel(niche, postsPerDay);
      nextLabel = next.isTomorrow ? `${next.label} (amanhã)` : `${next.label} (hoje)`;
    } else {
      // Horários fixos VIÁVEIS (>= 07:00): o próximo "HH:MM" >= agora (BRT);
      // senão o 1º de amanhã. Se TODOS forem < 07:00, não há próximo viável.
      const sorted = [...scheduleTimes].filter((t) => t >= MIN_FIXED_TIME).sort();
      if (sorted.length === 0) {
        nextLabel = null;
      } else {
        const nowBrt = new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date());
        const upcoming = sorted.find((t) => t >= nowBrt);
        nextLabel = upcoming ? `${upcoming} (hoje)` : `${sorted[0]} (amanhã)`;
      }
    }
  }

  // ── REDES ──────────────────────────────────────────────────────────────────
  const networkLabels = connectedPlatforms
    .map((p) => PLATFORM_LABEL[p as Platform] ?? p)
    .join(', ');

  return (
    <div
      className={`space-y-4 rounded-xl border p-5 ${
        isOn ? 'border-brand/30 bg-brand/[0.05]' : 'border-amber-500/40 bg-amber-500/[0.06]'
      }`}
    >
      {/* SELO de estado */}
      <div className="flex flex-wrap items-center gap-2">
        {isOn ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-sm font-semibold text-emerald-400 ring-1 ring-emerald-500/30">
              <span className="size-2 rounded-full bg-emerald-400" />
              Automação LIGADA
            </span>
            <h3 className="font-heading text-lg font-semibold">Status da automação</h3>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-sm font-semibold text-amber-400 ring-1 ring-amber-500/30">
              <AlertTriangle className="size-3.5" />
              Automação pausada
            </span>
            <h3 className="font-heading text-lg font-semibold">Status da automação</h3>
          </>
        )}
      </div>

      {isOn ? (
        <p className="text-sm text-muted-foreground">
          Você não precisa fazer mais nada. O Postador cria e publica seu conteúdo
          sozinho — abaixo, exatamente quando e onde.
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Falta um passo para o piloto automático rodar sozinho:
          </p>
          <ul className="space-y-1.5">
            {missing.map((m) => (
              <li key={m} className="flex items-start gap-2 text-sm font-medium text-amber-300">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                {m}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* GRID de transparência: modo, horários, próxima, última, redes */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex gap-2">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Modo</p>
            <p className="text-muted-foreground">{info.label} — {info.desc}.</p>
          </div>
        </div>

        <div className="flex gap-2">
          <Clock className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Horários{usePeak ? ' (picos do nicho)' : ' (fixos)'}</p>
            <p className="text-muted-foreground">
              {timesLabel || '—'} · BRT
            </p>
            <p className="text-xs text-muted-foreground/80">
              {postsPerDay} post{postsPerDay !== 1 ? 's' : ''}/dia · {diasLabel} (~{weeklyPosts}/semana)
            </p>
            {/* B6e — aviso: horário fixo antes das 07:00 não dispara (o cron
                planeja o dia por volta das 06:00 BRT). */}
            {hasEarlyFixedTimes && (
              <p className="mt-1 flex items-start gap-1 text-xs text-amber-400">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                {earlyFixedTimes.join(' · ')} não dispara(m): horários antes das
                07:00 (BRT) ficam antes do planejamento do dia. Use um horário a
                partir das 07:00.
              </p>
            )}
          </div>
        </div>

        <div className="flex gap-2">
          <Send className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Próxima publicação</p>
            <p className="text-muted-foreground">
              {nextLabel
                ? `${nextLabel} · BRT`
                : isOn
                  ? 'Sem horário viável — ajuste a agenda para depois das 07:00'
                  : 'Pausada até resolver o que falta acima'}
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <History className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Última publicação</p>
            <p className="text-muted-foreground">
              {lastPublishedAt
                ? `${formatBrtDateTime(lastPublishedAt)}${
                    lastPublishedPlatform
                      ? ` · ${PLATFORM_LABEL[lastPublishedPlatform as Platform] ?? lastPublishedPlatform}`
                      : ''
                  }`
                : 'Ainda nenhuma — o primeiro post está a caminho'}
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <Share2 className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Redes</p>
            <p className="text-muted-foreground">
              {networkLabels || 'Nenhuma conectada'}
            </p>
          </div>
        </div>

        {/* B6c — deixa explícito que a IA reveza FORMATOS de mídia (carrossel /
            reel / imagem) automaticamente. Texto é lane separada (Threads), então
            NÃO entra no rodízio citado aqui. */}
        <div className="flex gap-2">
          <Shuffle className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Formatos</p>
            <p className="text-muted-foreground">
              reveza carrossel, reel e imagem automaticamente, pegando carona em
              assuntos em alta do momento
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <Eye className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Onde ver</p>
            <p className="text-muted-foreground">
              tudo aparece na sua linha de conteúdo logo abaixo: o que já saiu, o que está saindo e o que vem em seguida.
            </p>
          </div>
        </div>
      </div>

      {isOn && !hasPublications && (
        <div className="rounded-lg bg-card/60 p-3 text-sm">
          <strong>Por que ainda não há posts?</strong> Está tudo certo — seu primeiro
          conteúdo é gerado no próximo ciclo (todo dia de manhã) e publicado no horário
          de pico acima. Nada quebrou e você não precisa fazer nada.
        </div>
      )}

      <div className="border-t border-border/50 pt-3">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <CalendarClock className="size-3.5" />
          Como funciona
        </p>
        <ol className="space-y-1 text-sm text-muted-foreground">
          {/* B6b — o produto reveza vários formatos, não só "texto + imagem". */}
          <li><strong className="text-foreground">1.</strong> A IA cria o conteúdo (carrossel, reel animado, imagem ou texto) no seu nicho e na sua voz.</li>
          <li><strong className="text-foreground">2.</strong> Ele entra na fila e é agendado para o horário de pico.</li>
          <li><strong className="text-foreground">3.</strong> {info.step3}</li>
        </ol>
      </div>
    </div>
  );
}
