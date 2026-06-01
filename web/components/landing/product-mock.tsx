import {
  Aperture,
  CheckCircle2,
  Clock3,
  Heart,
  ImageIcon,
  Layers,
  MessageCircle,
  Sparkles,
  TrendingUp,
  Video,
} from 'lucide-react';

// ============================================================
// ProductMock — visual de produto cinematográfico, 100% HTML/CSS.
// Janela de app "Fila de conteúdo" + celular com post gerado +
// cartões de telemetria flutuantes, sobre um conic glow girando.
// Sem imagens externas; usa tokens semânticos + accent de marca.
// ============================================================

const QUEUE = [
  {
    icon: Video,
    title: 'Reel · Bastidores do lançamento',
    meta: 'Roteiro + narração + legenda',
    time: 'Hoje, 18:30',
    state: 'agendado' as const,
  },
  {
    icon: Layers,
    title: 'Carrossel · 5 erros que travam seu alcance',
    meta: '7 slides gerados',
    time: 'Amanhã, 09:00',
    state: 'agendado' as const,
  },
  {
    icon: ImageIcon,
    title: 'Post · Frase de autoridade',
    meta: 'Imagem + hashtags',
    time: 'Publicado · 12:05',
    state: 'publicado' as const,
  },
];

export function ProductMock() {
  return (
    <div className="relative">
      {/* Conic glow girando atrás do mock */}
      <div
        aria-hidden
        className="animate-spin-slow pointer-events-none absolute left-1/2 top-1/2 -z-10 size-[140%] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-40 blur-3xl [background:conic-gradient(from_0deg,var(--brand),transparent_35%,var(--iris),transparent_70%,var(--brand))]"
      />
      <div
        aria-hidden
        className="animate-pulse-glow pointer-events-none absolute -inset-x-10 -top-12 -bottom-12 -z-10 rounded-[3.5rem] bg-[radial-gradient(50%_50%_at_50%_40%,var(--brand),transparent_70%)] opacity-30 blur-2xl"
      />

      {/* Painel principal — janela de app com borda em gradiente */}
      <div className="border-gradient relative overflow-hidden rounded-[1.75rem] bg-card/85 shadow-2xl shadow-foreground/15 ring-1 ring-foreground/10 backdrop-blur-xl">
        {/* Barra de janela */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-muted/40 px-4 py-3">
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <div className="ml-3 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Sparkles className="size-3.5 text-brand" />
            Postador Automático · Fila de conteúdo
          </div>
          <span className="ml-auto hidden items-center gap-1.5 rounded-full bg-brand/12 px-2 py-0.5 text-[11px] font-medium text-brand sm:inline-flex">
            <span className="size-1.5 animate-pulse rounded-full bg-brand" />
            Piloto automático
          </span>
        </div>

        <div className="grid gap-0 p-5 sm:grid-cols-[1.45fr_1fr] sm:gap-6">
          {/* Coluna esquerda — fila + mini-stats */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <p className="font-heading text-sm font-semibold">Esta semana</p>
              <span className="text-[11px] text-muted-foreground">7 publicações agendadas</span>
            </div>

            {/* mini-barra de progresso semanal */}
            <div className="flex items-end gap-1.5" aria-hidden>
              {[40, 70, 55, 90, 65, 80, 50].map((h, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t-sm bg-gradient-to-t from-brand/30 to-brand/70"
                  style={{ height: `${Math.round(h * 0.32)}px` }}
                />
              ))}
            </div>

            {QUEUE.map((item) => (
              <div
                key={item.title}
                className="group flex items-start gap-3 rounded-2xl border border-border/70 bg-background/60 p-3 transition-colors hover:border-brand/40"
              >
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand/12 text-brand">
                  <item.icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium leading-tight">{item.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{item.meta}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {item.state === 'publicado' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand">
                      <CheckCircle2 className="size-3.5" />
                      Publicado
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <Clock3 className="size-3.5" />
                      Agendado
                    </span>
                  )}
                  <span className="text-[10px] text-muted-foreground/70">{item.time}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Coluna direita — celular com post gerado */}
          <div className="relative mt-2 hidden sm:block">
            <div className="mx-auto w-full max-w-[210px] overflow-hidden rounded-[2.2rem] border-[5px] border-foreground/85 bg-foreground/90 p-1.5 shadow-2xl shadow-foreground/30">
              <div className="overflow-hidden rounded-[1.7rem] bg-card">
                {/* topo do app social */}
                <div className="flex items-center gap-2 px-3 py-2.5">
                  <span className="flex size-6 items-center justify-center rounded-full bg-gradient-to-tr from-brand to-iris text-[10px] font-bold text-brand-foreground">
                    M
                  </span>
                  <span className="text-[11px] font-semibold">sua.marca</span>
                  <Aperture className="ml-auto size-3.5 text-muted-foreground" />
                </div>
                {/* "imagem" gerada — gradiente de marca com headline */}
                <div className="relative aspect-square overflow-hidden bg-gradient-to-br from-brand/30 via-card to-iris/25">
                  <div className="absolute inset-0 bg-dot-grid opacity-40" />
                  <div
                    aria-hidden
                    className="absolute -right-6 -top-6 size-24 rounded-full bg-brand/30 blur-2xl"
                  />
                  <div className="absolute inset-0 flex flex-col justify-end p-3">
                    <span className="mb-1.5 w-fit rounded-md bg-brand px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-brand-foreground">
                      Gerado por IA
                    </span>
                    <p className="font-heading text-[14px] font-bold leading-tight text-foreground">
                      Consistência vence talento.
                    </p>
                  </div>
                </div>
                {/* ações */}
                <div className="flex items-center gap-3 px-3 py-2 text-muted-foreground">
                  <Heart className="size-3.5 fill-brand/80 text-brand" />
                  <MessageCircle className="size-3.5" />
                  <span className="ml-auto text-[9px] text-muted-foreground/70">2.418 curtidas</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Cartão flutuante — economia de tempo */}
      <div className="animate-float absolute -bottom-5 -left-3 hidden items-center gap-2.5 rounded-2xl border border-border bg-card/95 px-3.5 py-2.5 shadow-xl ring-1 ring-foreground/10 backdrop-blur sm:flex">
        <span className="flex size-8 items-center justify-center rounded-xl bg-brand/12 text-brand">
          <Clock3 className="size-4" />
        </span>
        <div className="leading-tight">
          <p className="text-[11px] text-muted-foreground">Tempo economizado</p>
          <p className="font-heading text-sm font-semibold">+14h por semana</p>
        </div>
      </div>

      {/* Cartão flutuante — crescimento de alcance */}
      <div className="animate-float-delayed absolute -right-3 -top-5 hidden items-center gap-2.5 rounded-2xl border border-border bg-card/95 px-3.5 py-2.5 shadow-xl ring-1 ring-foreground/10 backdrop-blur md:flex">
        <span className="flex size-8 items-center justify-center rounded-xl bg-iris/15 text-iris">
          <TrendingUp className="size-4" />
        </span>
        <div className="leading-tight">
          <p className="text-[11px] text-muted-foreground">Alcance no mês</p>
          <p className="font-heading text-sm font-semibold">
            +218% <span className="text-[11px] font-normal text-brand">↑</span>
          </p>
        </div>
      </div>
    </div>
  );
}
