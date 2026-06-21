'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, CheckCircle2, Copy, Film, Loader2 } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { markScriptUsed } from '@/app/(dashboard)/actions';

// M-53 — lista de roteiros gerados pelo Roteirista. Cada roteiro mostra o tema,
// os créditos estimados e as N cenas. O roteiro é exibido em DOIS blocos que
// espelham o fluxo real do Flow: a CENA 1 traz o "prompt completo (cole no
// Flow)"; as CENAS 2..N trazem só a fala ("selecione a cena anterior como
// referência e cole só a fala") — sem repetir o prompt completo. "Copiar tudo"
// reflete isso.

type Scene = {
  role: string;
  durationS: number;
  fala: string;
  cenario: string;
  camera: string;
  roupa: string;
  iluminacao: string;
  mic: string;
  broll: string;
  flowPrompt: string;
};

type Tool = { name: string; url: string };

export type ScriptItem = {
  id: string;
  topic: string;
  format: string;
  sceneCount: number;
  sceneDurationS: number;
  creditsEstimated: number;
  used: boolean;
  createdAt: string;
  scenes: Scene[];
  tools: Tool[];
};

const ROLE_LABEL: Record<string, string> = {
  gancho: 'Gancho',
  ferramenta: 'Ferramenta',
  passo: 'Passo',
  ponto: 'Ponto',
  payoff: 'Payoff',
  cta: 'CTA',
};

const FORMAT_LABEL: Record<string, string> = {
  ferramentas: 'Ferramentas',
  tutorial: 'Tutorial',
  erro: 'Erro comum',
  mito: 'Mito x verdade',
  noticia: 'Notícia',
};

/** Botão de copiar com feedback visual (vira check por 1.5s). */
function CopyButton({
  text,
  label = 'Copiar',
  variant = 'ghost',
}: {
  text: string;
  label?: string;
  variant?: 'ghost' | 'outline';
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Copiado!');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Não foi possível copiar.');
    }
  }

  return (
    <Button variant={variant} size="sm" onClick={handleCopy}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {label}
    </Button>
  );
}

/**
 * Toggle "Marcar como usado" / "Usado ✓" (MELHORIA 4). Quando marcado, o
 * roteiro passa a descontar o orçamento de créditos do mês.
 */
function UsedToggle({ scriptId, used }: { scriptId: string; used: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleToggle() {
    const next = !used;
    startTransition(async () => {
      const result = await markScriptUsed({ scriptId, used: next });
      if (!result.success) {
        toast.error(result.error);
      } else {
        toast.success(next ? 'Marcado como usado.' : 'Desmarcado.');
        router.refresh();
      }
    });
  }

  return (
    <Button
      variant={used ? 'default' : 'outline'}
      size="sm"
      onClick={handleToggle}
      disabled={pending}
    >
      {pending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : used ? (
        <CheckCircle2 className="size-3.5" />
      ) : (
        <Check className="size-3.5" />
      )}
      {used ? 'Usado' : 'Marcar como usado'}
    </Button>
  );
}

/** Monta o texto completo do roteiro (para "copiar tudo").
 *
 * Reflete o fluxo REAL do Flow: a Cena 1 cola o prompt COMPLETO; as Cenas 2..N
 * são geradas selecionando a cena anterior como referência e colando SÓ A FALA
 * (não repete avatar/cenário/câmera). Por isso o "copiar tudo" não despeja
 * prompt completo nas Cenas 2..N — apenas a fala. */
function buildFullText(script: ScriptItem): string {
  const lines: string[] = [
    `# ${script.topic}`,
    `Formato: ${FORMAT_LABEL[script.format] ?? script.format}`,
    `${script.sceneCount} cenas × ${script.sceneDurationS}s — ${script.creditsEstimated} créditos`,
    '',
  ];
  script.scenes.forEach((s, i) => {
    lines.push(`### CENA ${i + 1} — ${ROLE_LABEL[s.role] ?? s.role} (${s.durationS}s)`);
    lines.push(`Fala: ${s.fala}`);
    lines.push(`B-roll: ${s.broll}`);
    if (i === 0) {
      // Cena 1: prompt completo pra colar no Flow (text-to-video).
      lines.push('Prompt completo (cole no Flow):');
      lines.push(s.flowPrompt);
    } else {
      // Cenas 2..N: referenciar a cena anterior e colar a fala com prefixo.
      lines.push('Selecione a cena anterior como referência e cole só a fala:');
      lines.push(s.flowPrompt);
    }
    lines.push('');
  });
  // Bloco de LINKS REAIS pronto pra colar NA LEGENDA do post (caminho honesto do
  // CTA "os links estão na legenda"). Só ferramentas com link real entram; nunca
  // se promete "link na bio". Espelha buildCaptionLinksBlock do motor.
  const toolsWithLinks = script.tools.filter((t) => t.name?.trim() && t.url?.trim());
  if (toolsWithLinks.length > 0) {
    lines.push('');
    lines.push('🔗 Ferramentas do vídeo (cole na LEGENDA do post):');
    toolsWithLinks.forEach((t) => lines.push(`• ${t.name.trim()} → ${t.url.trim()}`));
  }
  return lines.join('\n');
}

function ScriptCard({ script }: { script: ScriptItem }) {
  const created = new Date(script.createdAt).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
  });

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <Film className="size-4 text-iris" />
          {script.topic}
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          <Badge variant="default">
            {FORMAT_LABEL[script.format] ?? script.format}
          </Badge>
          <Badge variant="secondary">
            {script.sceneCount} cenas × {script.sceneDurationS}s
          </Badge>
          <Badge variant="outline">{script.creditsEstimated} créditos</Badge>
          {script.used && (
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="size-3" /> Usado
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">{created}</span>
        </CardDescription>
        <div className="col-start-2 row-span-2 row-start-1 flex flex-col items-end gap-2 self-start justify-self-end">
          <CopyButton text={buildFullText(script)} label="Copiar tudo" variant="outline" />
          <UsedToggle scriptId={script.id} used={script.used} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {script.scenes.map((scene, i) => (
          <div
            key={i}
            className="rounded-lg border border-foreground/10 bg-muted/30 p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-iris">
                Cena {i + 1} · {ROLE_LABEL[scene.role] ?? scene.role} · {scene.durationS}s
              </span>
            </div>
            <p className="text-sm text-foreground">{scene.fala}</p>
            {scene.broll && (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium">B-roll:</span> {scene.broll}
              </p>
            )}
            {i === 0 ? (
              // Cena 1: prompt COMPLETO pra colar no Flow (text-to-video).
              <>
                <div className="rounded-md bg-background/60 p-2">
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Prompt completo (cole no Flow)
                  </p>
                  <p className="text-xs text-muted-foreground">{scene.flowPrompt}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <CopyButton text={scene.fala} label="Copiar fala" />
                  <CopyButton text={scene.flowPrompt} label="Copiar prompt" />
                </div>
              </>
            ) : (
              // Cenas 2..N: referenciar a cena anterior e colar a fala com prefixo.
              <>
                <div className="rounded-md bg-background/60 p-2">
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Selecione a cena anterior como referência e cole só a fala
                  </p>
                  <p className="text-xs text-muted-foreground">{scene.flowPrompt}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <CopyButton text={scene.flowPrompt} label="Copiar fala" />
                </div>
              </>
            )}
          </div>
        ))}

        {script.tools.length > 0 && (
          <div className="rounded-lg border border-foreground/10 p-3">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Ferramentas (recompensa do CTA)
            </p>
            <ul className="space-y-1 text-sm">
              {script.tools.map((tool, i) => (
                <li key={i} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{tool.name}</span>
                  <a
                    href={tool.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-iris underline underline-offset-2"
                  >
                    {tool.url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ScriptList({ scripts }: { scripts: ScriptItem[] }) {
  if (scripts.length === 0) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Nenhum roteiro ainda. Clique em <strong>Gerar roteiro agora</strong> para criar o primeiro.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {scripts.map((script) => (
        <ScriptCard key={script.id} script={script} />
      ))}
    </div>
  );
}
