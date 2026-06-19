'use client';

import { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Video, X, Loader2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getVideoUploadUrl, createVideoPost } from '@/app/(dashboard)/actions';

// W-41 — "Enviar meu vídeo": o usuário sobe o vídeo (clone do Flow / gravação
// própria), a IA escreve a legenda no estilo da marca e o post entra na fila
// como reel pra revisão. Upload DIRETO pro R2 via URL pré-assinada.
const MAX_MB = 200;

export function UploadVideoButton({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFile(null);
    setTopic('');
    setBusy(false);
    setStage('');
  }
  function close() {
    if (!busy) {
      setOpen(false);
      reset();
    }
  }

  async function handleSubmit() {
    if (!file) return toast.error('Escolha um vídeo.');
    if (topic.trim().length < 3) return toast.error('Descreva o tema do vídeo.');
    if (file.size > MAX_MB * 1024 * 1024) return toast.error(`Vídeo muito grande (máx. ${MAX_MB}MB).`);

    setBusy(true);
    try {
      setStage('Preparando o envio...');
      const presign = await getVideoUploadUrl(file.type, file.size);
      if (!presign.success) {
        toast.error(presign.error);
        setBusy(false);
        setStage('');
        return;
      }

      setStage('Enviando o vídeo...');
      const put = await fetch(presign.uploadUrl, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type },
      });
      if (!put.ok) {
        toast.error('Falha ao enviar o vídeo. Tente de novo.');
        setBusy(false);
        setStage('');
        return;
      }

      setStage('Escrevendo a legenda com IA...');
      const created = await createVideoPost(presign.publicUrl, topic.trim());
      if (!created.success) {
        toast.error(created.error);
        setBusy(false);
        setStage('');
        return;
      }

      toast.success('Vídeo na fila! Revise e aprove pra publicar.');
      setOpen(false);
      reset();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro no envio.');
      setBusy(false);
      setStage('');
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} className={className}>
        <Video className="size-4 mr-1" /> Enviar meu vídeo
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-heading text-base font-semibold">Enviar meu vídeo</h3>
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
              Suba seu vídeo (ex.: o que você criou no Flow). A IA escreve a legenda no seu
              estilo e ele entra na fila como reel pra você revisar antes de publicar.
            </p>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground transition hover:border-brand/50 disabled:opacity-50"
            >
              <UploadCloud className="size-4" />
              {file ? file.name : 'Escolher vídeo (MP4, MOV, WEBM)'}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />

            <div className="mt-3">
              <label className="text-xs text-muted-foreground">
                Sobre o que é o vídeo? (a IA escreve a legenda a partir disso)
              </label>
              <Textarea
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                disabled={busy}
                placeholder="Ex.: como usar IA pra resumir um PDF de 30 páginas em 2 minutos"
                className="mt-1 min-h-[70px] text-sm"
              />
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={close} disabled={busy}>
                Cancelar
              </Button>
              <Button size="sm" onClick={handleSubmit} disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-1" />
                    {stage || 'Enviando...'}
                  </>
                ) : (
                  'Enviar pra fila'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
