'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PenLine, X, Loader2, Images, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { createCustomPost } from '@/app/(dashboard)/actions';

// ============================================================
// M-109 #post-sob-medida — "Post sob medida" (M-104b, lado do painel).
//
// O cliente escreve o ASSUNTO + FATOS e escolhe o formato (Carrossel ou Texto);
// a IA monta o post usando SÓ o que ele digitou e o envia pra FILA DE APROVAÇÃO
// (entra como 'pending' — NUNCA publica sozinho). Copy HONESTA de propósito: o
// botão diz "Enviar pra fila de aprovação", não "postar agora"; o dialog avisa
// que consome 1 geração do plano (igual ao regenerar).
// Dialog inline (mesmo padrão do UploadVideoButton) — sem dependência extra.
// ============================================================

type Format = 'carousel' | 'text';

export function CustomPostDialog({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState('');
  const [format, setFormat] = useState<Format>('carousel');
  const [busy, setBusy] = useState(false);

  function reset() {
    setTopic('');
    setFormat('carousel');
    setBusy(false);
  }
  function close() {
    if (!busy) {
      setOpen(false);
      reset();
    }
  }

  async function handleSubmit() {
    const clean = topic.trim();
    if (clean.length < 10) {
      return toast.error('Escreva o assunto e os fatos (pelo menos uma frase).');
    }

    setBusy(true);
    try {
      const result = await createCustomPost({ topic: clean, format });
      if (!result.success) {
        toast.error(result.error);
        setBusy(false);
        return;
      }
      toast.success('Post sob medida na fila! Revise e aprove quando quiser.');
      setOpen(false);
      reset();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar o post.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} className={className}>
        <PenLine className="size-4 mr-1" /> Post sob medida
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-heading text-base font-semibold">Post sob medida</h3>
              <button
                onClick={close}
                disabled={busy}
                className="text-muted-foreground transition hover:text-foreground disabled:opacity-40"
                aria-label="Fechar"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="mb-4 text-xs text-muted-foreground">
              A IA escreve o post usando <strong>só o que você digitar aqui</strong> — ela não
              inventa dados, números nem fontes. O post entra na fila como pendente pra sua
              revisão (você aprova quando quiser). Consome 1 geração do seu plano, igual a
              regenerar.
            </p>

            <label className="text-xs text-muted-foreground">
              Assunto e fatos (o post usa SÓ o que você escrever aqui)
            </label>
            <Textarea
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              disabled={busy}
              maxLength={2000}
              placeholder="Ex.: Lancei um novo recurso no meu app que gera legendas automáticas. Ele já foi testado por 200 usuários e economiza cerca de 3 horas por semana."
              className="mt-1 min-h-[110px] text-base md:text-sm"
            />

            <div className="mt-4">
              <span className="text-xs text-muted-foreground">Formato</span>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setFormat('carousel')}
                  className={`flex items-center justify-center gap-2 rounded-lg border p-2.5 text-sm transition disabled:opacity-50 ${
                    format === 'carousel'
                      ? 'border-brand bg-brand/10 text-foreground'
                      : 'border-border text-muted-foreground hover:border-brand/50'
                  }`}
                  aria-pressed={format === 'carousel'}
                >
                  <Images className="size-4" /> Carrossel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setFormat('text')}
                  className={`flex items-center justify-center gap-2 rounded-lg border p-2.5 text-sm transition disabled:opacity-50 ${
                    format === 'text'
                      ? 'border-brand bg-brand/10 text-foreground'
                      : 'border-border text-muted-foreground hover:border-brand/50'
                  }`}
                  aria-pressed={format === 'text'}
                >
                  <Type className="size-4" /> Texto
                </button>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={close} disabled={busy}>
                Cancelar
              </Button>
              <Button size="sm" onClick={handleSubmit} disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-1" />
                    Enviando...
                  </>
                ) : (
                  'Enviar pra fila de aprovação'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
