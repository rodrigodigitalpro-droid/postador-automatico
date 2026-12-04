'use client';

import { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Video, X, Loader2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getVideoUploadUrl, createVideoPost } from '@/app/(dashboard)/actions';
import { MOLD_LINE, OPENING_MOLDS, type BrandLine } from '@/lib/post-marks';

// Fase 15 (M-272) — rótulos das 4 linhas editoriais (Playbook §2).
const LINE_LABELS: Record<BrandLine, string> = {
  demo: 'Demo',
  noticia: 'Notícia com fonte',
  do_zero: 'Do zero aos 100 mil',
  por_tras_robo: 'Por trás do robô',
  por_tras: 'Por trás do avatar (dormente)',
};

// W-41 — "Enviar meu vídeo": o usuário sobe o vídeo (clone do Flow / gravação
// própria) e o motor faz DUAS coisas: (1) EDITA o vídeo (legenda karaokê,
// b-roll por IA e música) e (2) a IA escreve a legenda no estilo da marca. O
// post entra na fila como reel pra revisão. Upload DIRETO pro R2 via URL
// pré-assinada.
// G5-upload-copy — a edição é BEST-EFFORT e gated por env (pode estar off): a
// copy descreve o que costuma acontecer SEM prometer/garantir a edição, e sempre
// manda revisar o resultado na fila antes de publicar.
// NOTA: citar "b-roll por IA" aqui está CORRETO e diverge do auto-reel de
// propósito — o fluxo de upload usa o pipeline TALKING-HEAD (F2/M-75: 1 imagem
// por trecho de explicação/demo), enquanto o auto-reel v4 é o animado sem
// b-roll (por isso o toast do "Gerar reel agora" não cita b-roll).
const MAX_MB = 200;

export function UploadVideoButton({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  // Fase 15 (M-272/M-273) — marcas do post. M-276: o avatar de IA começa
  // DESMARCADO (Playbook v1.1, fase sem avatar: sem avatar, o post sai sem o
  // rótulo de IA da rede — RB53s/RB54s). Marque só quando o avatar aparece.
  const [hasAiAvatar, setHasAiAvatar] = useState(false);
  const [brandLine, setBrandLine] = useState<BrandLine | ''>('');
  const [openingMold, setOpeningMold] = useState('');
  const [seriesName, setSeriesName] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFile(null);
    setTopic('');
    setBusy(false);
    setStage('');
    setHasAiAvatar(false);
    setBrandLine('');
    setOpeningMold('');
    setSeriesName('');
    setEpisodeNumber('');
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
      const created = await createVideoPost(presign.publicUrl, topic.trim(), {
        hasAiAvatar,
        brandLine: brandLine || null,
        openingMold: openingMold || null,
        seriesName,
        episodeNumber,
      });
      if (!created.success) {
        toast.error(created.error);
        setBusy(false);
        setStage('');
        return;
      }

      toast.success('Vídeo na fila! A edição chega em alguns minutos — revise antes de publicar.');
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
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border bg-card p-5 shadow-2xl">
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
              Seu vídeo ganha edição automática (legenda karaokê, b-roll por IA e música) e a
              IA escreve a legenda no seu estilo. Revise o resultado na fila antes de publicar
              — a edição fica pronta em alguns minutos.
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
                className="mt-1 min-h-[70px] text-base md:text-sm"
              />
            </div>

            {/* Fase 15 (M-272/M-273) — marcas do post para o loop de aprendizado. */}
            <label className="mt-3 flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={hasAiAvatar}
                onChange={(e) => setHasAiAvatar(e.target.checked)}
                disabled={busy}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">É o avatar de IA</span>
                <span className="block text-muted-foreground">
                  Marque só se o avatar aparece no vídeo: o post sai com o rótulo de IA do
                  Instagram, do Threads e do YouTube.
                </span>
              </span>
            </label>

            <details className="mt-3 rounded-lg border border-border p-3 text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                Linha, molde e série (opcional)
              </summary>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Linha</span>
                  <select
                    value={brandLine}
                    onChange={(e) => {
                      const v = e.target.value as BrandLine | '';
                      setBrandLine(v);
                      if (openingMold && v && MOLD_LINE[openingMold as keyof typeof MOLD_LINE] !== v) {
                        setOpeningMold('');
                      }
                    }}
                    disabled={busy}
                    className="rounded-md border border-border bg-background px-2 py-1.5 text-base md:text-xs"
                  >
                    <option value="">Sem linha</option>
                    {(Object.keys(LINE_LABELS) as BrandLine[]).map((l) => (
                      <option key={l} value={l}>
                        {LINE_LABELS[l]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Molde de abertura</span>
                  <select
                    value={openingMold}
                    onChange={(e) => {
                      const m = e.target.value;
                      setOpeningMold(m);
                      if (m) setBrandLine(MOLD_LINE[m as keyof typeof MOLD_LINE]);
                    }}
                    disabled={busy}
                    className="rounded-md border border-border bg-background px-2 py-1.5 text-base md:text-xs"
                  >
                    <option value="">Sem molde</option>
                    {OPENING_MOLDS.filter((m) => !brandLine || MOLD_LINE[m] === brandLine).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Série</span>
                  <input
                    value={seriesName}
                    onChange={(e) => setSeriesName(e.target.value)}
                    disabled={busy}
                    maxLength={80}
                    placeholder="Ex.: Semana N"
                    className="rounded-md border border-border bg-background px-2 py-1.5 text-base md:text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Episódio</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={episodeNumber}
                    onChange={(e) => setEpisodeNumber(e.target.value)}
                    disabled={busy || !seriesName.trim()}
                    className="rounded-md border border-border bg-background px-2 py-1.5 text-base md:text-xs"
                  />
                </label>
              </div>
            </details>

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
