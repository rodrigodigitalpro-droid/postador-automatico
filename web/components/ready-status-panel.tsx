import { CheckCircle2, Sparkles, Clock, Eye } from 'lucide-react';

// ============================================================
// ReadyStatusPanel (W-31) — fecha o "vale da morte" pós-onboarding:
// diz ao usuário, na Fila de Conteúdo, que ESTÁ tudo configurado, que o
// autopilot está ATIVO, QUANDO o conteúdo é gerado e COMO funciona — para
// a fila vazia não parecer "não está funcionando / esqueci de algo".
// ============================================================

const MODE_INFO: Record<string, { label: string; desc: string; step3: string }> = {
  manual: {
    label: 'Aprovação manual',
    desc: 'cada post espera o seu OK antes de publicar',
    step3: 'Você revisa e aprova — e ele publica no Instagram.',
  },
  gate: {
    label: 'Piloto com curadoria',
    desc: 'a IA publica sozinha os posts bons; os duvidosos esperam sua revisão',
    step3: 'A IA publica sozinha os posts acima da nota; os duvidosos esperam seu OK.',
  },
  auto: {
    label: 'Piloto automático total',
    desc: 'publica tudo automaticamente, sem revisão',
    step3: 'Ele publica tudo automaticamente no Instagram.',
  },
};

export function ReadyStatusPanel({
  mode,
  postsPerDay,
  scheduleDays,
  hasPublications,
}: {
  mode: string;
  postsPerDay: number;
  scheduleDays: number[];
  hasPublications: boolean;
}) {
  const info = MODE_INFO[mode] ?? MODE_INFO.manual;
  const activeDays = scheduleDays.length === 0 ? 7 : scheduleDays.length;
  const weeklyTotal = postsPerDay * activeDays;
  const diasLabel = activeDays === 7 ? 'todos os dias' : `${activeDays} dia${activeDays !== 1 ? 's' : ''}/semana`;
  const freqLabel = `${postsPerDay} post${postsPerDay !== 1 ? 's' : ''}/dia · ${diasLabel} (~${weeklyTotal}/semana)`;

  return (
    <div className="space-y-4 rounded-xl border border-brand/30 bg-brand/[0.05] p-5">
      <div className="flex items-center gap-2">
        <CheckCircle2 className="size-5 text-brand" />
        <h3 className="font-heading text-lg font-semibold">
          Tudo pronto — seu autopilot está ativo
        </h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Você não precisa fazer mais nada. O Postador cria seu conteúdo sozinho,
        no nicho e na voz da sua marca.
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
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
            <p className="font-semibold">Agenda</p>
            <p className="text-muted-foreground">
              {freqLabel}, gerado de manhã (por volta das 6h, horário de Brasília).
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Eye className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="text-sm">
            <p className="font-semibold">Onde ver</p>
            <p className="text-muted-foreground">os posts aparecem na fila aqui embaixo.</p>
          </div>
        </div>
      </div>

      {!hasPublications && (
        <div className="rounded-lg bg-card/60 p-3 text-sm">
          <strong>Por que a fila está vazia?</strong> Está tudo certo — seu primeiro
          conteúdo é gerado no próximo ciclo (todo dia de manhã) e vai aparecer aqui.
          Nada quebrou e você não precisa fazer nada.
        </div>
      )}

      <div className="border-t border-border/50 pt-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Como funciona
        </p>
        <ol className="space-y-1 text-sm text-muted-foreground">
          <li><strong className="text-foreground">1.</strong> A IA cria o conteúdo (texto + imagem) no seu nicho e na sua voz.</li>
          <li><strong className="text-foreground">2.</strong> Ele aparece aqui na fila de conteúdo.</li>
          <li><strong className="text-foreground">3.</strong> {info.step3}</li>
        </ol>
      </div>
    </div>
  );
}
