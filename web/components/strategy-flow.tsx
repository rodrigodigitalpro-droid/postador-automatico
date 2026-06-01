'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, Loader2, Check, Pencil, ArrowRight, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import type { Briefing, Strategy } from '@/lib/strategy-synth';
import {
  saveBriefing,
  generateStrategy,
  updateStrategy,
  activateStrategy,
} from '@/app/(dashboard)/strategy/actions';

// ============================================================
// Briefing — 7 blocos (espelha briefingSchema)
// ============================================================
const STEPS: {
  key: keyof Briefing;
  title: string;
  helper: string;
  placeholder: string;
}[] = [
  {
    key: 'objetivoMeta',
    title: 'Objetivo & Meta',
    helper: 'O que a marca quer alcançar nos próximos 3–6 meses e a meta concreta.',
    placeholder: 'Ex.: Vender meu curso de finanças; meta de 30 vendas/mês e crescer autoridade no nicho.',
  },
  {
    key: 'ofertaMonetizacao',
    title: 'Oferta & Monetização',
    helper: 'O que você vende (ou vai vender), ticket e como ganha dinheiro.',
    placeholder: 'Ex.: Curso online R$497, mentoria R$2k/mês; também afiliações de ferramentas.',
  },
  {
    key: 'publicoICP',
    title: 'Público (ICP)',
    helper: 'Para quem você fala, a maior dor que resolve e a transformação que entrega.',
    placeholder: 'Ex.: Profissionais CLT de 28–40 que querem renda extra e sair das dívidas.',
  },
  {
    key: 'posicionamento',
    title: 'Posicionamento',
    helper: 'Como quer ser percebido, seu diferencial único e referências que admira.',
    placeholder: 'Ex.: Autoridade séria mas acessível; diferencial é ensinar com exemplos reais.',
  },
  {
    key: 'mensagemVoz',
    title: 'Mensagem & Voz',
    helper: 'Tom de voz, valores e o que você NUNCA quer dizer.',
    placeholder: 'Ex.: Tom motivacional e direto; nunca prometer enriquecimento fácil.',
  },
  {
    key: 'conteudo',
    title: 'Conteúdo',
    helper: 'Formatos e redes prioritárias, temas que domina e frequência desejada.',
    placeholder: 'Ex.: Reels e carrosséis no Instagram; temas: investimentos e mentalidade; 1 post/dia.',
  },
  {
    key: 'restricoes',
    title: 'Restrições',
    helper: 'Nicho sensível, compliance ou assuntos a evitar.',
    placeholder: 'Ex.: Não dar recomendação de ativo específico; seguir regras do mercado financeiro.',
  },
];

const EMPTY_BRIEFING: Briefing = {
  objetivoMeta: '',
  ofertaMonetizacao: '',
  publicoICP: '',
  posicionamento: '',
  mensagemVoz: '',
  conteudo: '',
  restricoes: '',
};

export function StrategyFlow({
  initialBriefing,
  initialStrategy,
  status,
}: {
  initialBriefing: Briefing | null;
  initialStrategy: Strategy | null;
  status: 'draft' | 'active';
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [briefing, setBriefing] = useState<Briefing>(initialBriefing ?? EMPTY_BRIEFING);
  // Mostra o formulário se não há estratégia ainda, ou quando o usuário pede para reabrir.
  const [editingBriefing, setEditingBriefing] = useState<boolean>(!initialStrategy);
  const [step, setStep] = useState(0);

  function run(fn: () => Promise<{ success: boolean; error?: string }>, onOk?: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (res.success) {
        onOk?.();
        router.refresh();
      } else {
        setError(res.error ?? 'Algo deu errado.');
      }
    });
  }

  // ---------- BRIEFING (wizard) ----------
  if (editingBriefing) {
    const current = STEPS[step];
    const isLast = step === STEPS.length - 1;
    return (
      <div className="space-y-5">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">{current.title}</CardTitle>
              <span className="text-xs text-muted-foreground">
                Passo {step + 1} de {STEPS.length}
              </span>
            </div>
            <CardDescription>{current.helper}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* barra de progresso simples */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
              />
            </div>
            <Textarea
              value={briefing[current.key]}
              onChange={(e) =>
                setBriefing((b) => ({ ...b, [current.key]: e.target.value }))
              }
              placeholder={current.placeholder}
              rows={5}
              autoFocus
            />
            <div className="flex items-center justify-between gap-3">
              <Button
                type="button"
                variant="ghost"
                disabled={step === 0 || pending}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                <ArrowLeft className="size-4" /> Voltar
              </Button>

              {!isLast ? (
                <Button type="button" onClick={() => setStep((s) => s + 1)} disabled={pending}>
                  Próximo <ArrowRight className="size-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => saveBriefing(briefing),
                      () => setEditingBriefing(false),
                    )
                  }
                >
                  {pending ? (
                    <>
                      <Loader2 className="size-4 animate-spin" /> Salvando...
                    </>
                  ) : (
                    <>
                      <Check className="size-4" /> Salvar briefing
                    </>
                  )}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
        {initialStrategy && (
          <Button variant="ghost" className="text-muted-foreground" onClick={() => setEditingBriefing(false)}>
            Cancelar e voltar à estratégia
          </Button>
        )}
      </div>
    );
  }

  // ---------- SEM ESTRATÉGIA AINDA (briefing salvo) ----------
  if (!initialStrategy) {
    return (
      <div className="space-y-5">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Briefing salvo ✓</CardTitle>
            <CardDescription>
              Agora a IA vai sintetizar o cérebro de estratégia da sua marca a partir das suas respostas.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Button
              onClick={() => run(() => generateStrategy())}
              disabled={pending}
            >
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Gerando estratégia...
                </>
              ) : (
                <>
                  <Sparkles className="size-4" /> Gerar estratégia com IA
                </>
              )}
            </Button>
            <Button variant="outline" onClick={() => setEditingBriefing(true)} disabled={pending}>
              <Pencil className="size-4" /> Revisar briefing
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---------- ESTRATÉGIA GERADA ----------
  return (
    <StrategyView
      strategy={initialStrategy}
      status={status}
      pending={pending}
      error={error}
      onEditBriefing={() => setEditingBriefing(true)}
      onRegenerate={() => run(() => generateStrategy())}
      onActivate={() => run(() => activateStrategy())}
      onSave={(s) => run(() => updateStrategy(s))}
    />
  );
}

// ============================================================
// Visualização + edição da estratégia
// ============================================================
function StrategyView({
  strategy,
  status,
  pending,
  error,
  onEditBriefing,
  onRegenerate,
  onActivate,
  onSave,
}: {
  strategy: Strategy;
  status: 'draft' | 'active';
  pending: boolean;
  error: string | null;
  onEditBriefing: () => void;
  onRegenerate: () => void;
  onActivate: () => void;
  onSave: (s: Strategy) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Strategy>(strategy);

  const s = editing ? draft : strategy;

  return (
    <div className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Cérebro de Estratégia</h2>
          <Badge variant={status === 'active' ? 'default' : 'secondary'}>
            {status === 'active' ? 'Ativa' : 'Rascunho'}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {!editing ? (
            <>
              <Button variant="outline" size="sm" onClick={() => { setDraft(strategy); setEditing(true); }} disabled={pending}>
                <Pencil className="size-4" /> Editar
              </Button>
              <Button variant="outline" size="sm" onClick={onRegenerate} disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Regerar
              </Button>
              {status !== 'active' && (
                <Button size="sm" onClick={onActivate} disabled={pending}>
                  <Check className="size-4" /> Ativar estratégia
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button size="sm" onClick={() => { onSave(draft); setEditing(false); }} disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Salvar edições
              </Button>
            </>
          )}
        </div>
      </div>

      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onEditBriefing} disabled={pending}>
        <Pencil className="size-3.5" /> Revisar briefing
      </Button>

      {/* Posicionamento */}
      <Field label="Posicionamento" editing={editing} value={s.positioning}
        onChange={(v) => setDraft((d) => ({ ...d, positioning: v }))} textarea />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Objetivo" editing={editing} value={s.objective}
          onChange={(v) => setDraft((d) => ({ ...d, objective: v }))} />
        <Field label="Meta" editing={editing} value={s.metric}
          onChange={(v) => setDraft((d) => ({ ...d, metric: v }))} />
      </div>

      {/* Oferta */}
      <Card>
        <CardHeader><CardTitle className="text-base">Oferta</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="O que vende" editing={editing} value={s.offer.what}
            onChange={(v) => setDraft((d) => ({ ...d, offer: { ...d.offer, what: v } }))} />
          <Field label="Monetização" editing={editing} value={s.offer.monetization}
            onChange={(v) => setDraft((d) => ({ ...d, offer: { ...d.offer, monetization: v } }))} />
          <Field label="Ticket" editing={editing} value={s.offer.ticket ?? ''}
            onChange={(v) => setDraft((d) => ({ ...d, offer: { ...d.offer, ticket: v } }))} />
          <div className="sm:col-span-2">
            <Field
              label="Link de destino (oferta)"
              editing={editing}
              value={s.destinationUrl ?? ''}
              onChange={(v) => setDraft((d) => ({ ...d, destinationUrl: v.trim() || undefined }))}
              placeholder="https://… (página de vendas, WhatsApp, link na bio)"
              hint={
                editing
                  ? 'Opcional. Posts de fundo de funil ganham um link rastreável (UTMs) para este destino, medindo cliques e conversão.'
                  : s.destinationUrl
                    ? 'Posts de fundo de funil recebem um link rastreável para este destino.'
                    : undefined
              }
            />
          </div>
        </CardContent>
      </Card>

      {/* ICP */}
      <Card>
        <CardHeader><CardTitle className="text-base">Público ideal (ICP)</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Quem é" editing={editing} value={s.icp.who}
            onChange={(v) => setDraft((d) => ({ ...d, icp: { ...d.icp, who: v } }))} textarea />
          <Field label="Dores" editing={editing} value={s.icp.pains}
            onChange={(v) => setDraft((d) => ({ ...d, icp: { ...d.icp, pains: v } }))} textarea />
          <Field label="Desejos" editing={editing} value={s.icp.desires}
            onChange={(v) => setDraft((d) => ({ ...d, icp: { ...d.icp, desires: v } }))} textarea />
          <Field label="Transformação" editing={editing} value={s.icp.transformation}
            onChange={(v) => setDraft((d) => ({ ...d, icp: { ...d.icp, transformation: v } }))} textarea />
        </CardContent>
      </Card>

      {/* Pilares */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pilares de conteúdo</CardTitle>
          <CardDescription>Os temas centrais que constroem sua autoridade.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {s.pillars.map((p, i) => (
            <div key={i} className="rounded-lg border p-3">
              {editing ? (
                <div className="space-y-2">
                  <Input value={p.name}
                    onChange={(e) => setDraft((d) => {
                      const pillars = [...d.pillars];
                      pillars[i] = { ...pillars[i], name: e.target.value };
                      return { ...d, pillars };
                    })} placeholder="Nome do pilar" />
                  <Textarea value={p.description} rows={2}
                    onChange={(e) => setDraft((d) => {
                      const pillars = [...d.pillars];
                      pillars[i] = { ...pillars[i], description: e.target.value };
                      return { ...d, pillars };
                    })} placeholder="Do que trata" />
                </div>
              ) : (
                <>
                  <p className="font-medium">{p.name}</p>
                  <p className="text-sm text-muted-foreground">{p.description}</p>
                </>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Funil + Voz */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Mix de funil</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <FunnelRow label="Topo (atrair/valor)" value={s.funnelMix.topo} />
            <FunnelRow label="Meio (conexão/prova)" value={s.funnelMix.meio} />
            <FunnelRow label="Fundo (oferta)" value={s.funnelMix.fundo} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Voz da marca</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p><span className="font-medium">Tom:</span> {s.voice.tone}</p>
            <p className="font-medium text-foreground">Fazer:</p>
            <ul className="list-inside list-disc text-muted-foreground">
              {s.voice.dos.map((d, i) => <li key={i}>{d}</li>)}
            </ul>
            <p className="font-medium text-foreground">Evitar:</p>
            <ul className="list-inside list-disc text-muted-foreground">
              {s.voice.donts.map((d, i) => <li key={i}>{d}</li>)}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* KPIs */}
      <Card>
        <CardHeader><CardTitle className="text-base">KPIs</CardTitle></CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {s.kpis.map((k, i) => <Badge key={i} variant="secondary">{k}</Badge>)}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({
  label, value, editing, onChange, textarea, placeholder, hint,
}: {
  label: string; value: string; editing: boolean; onChange: (v: string) => void;
  textarea?: boolean; placeholder?: string; hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs uppercase tracking-wide text-muted-foreground">{label}</Label>
      {editing ? (
        textarea ? (
          <Textarea value={value} rows={2} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <Input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        )
      ) : (
        <p className="text-sm leading-relaxed">{value || <span className="text-muted-foreground">—</span>}</p>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function FunnelRow({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{value}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}
