import { formatarDataHoraBrt, formatarNumero, formatarPorcentagem, razao } from '@/lib/painel-dono/calculos';
import type { LinhaPost } from '@/lib/painel-dono/consultas';

// ============================================================
// P-0010 — posts dos últimos 30 dias com os retratos fixos de 24 h e 7 d,
// envios (D11), salvamentos (D12) e retenção (D10). Curtidas e comentários só
// no detalhe (title da linha). Célula sem dado = "sem dado" em cinza.
// ============================================================

const FORMATO: Record<string, string> = {
  carousel: 'Carrossel',
  reel: 'Reel',
  image: 'Imagem',
  text: 'Texto',
  video: 'Vídeo',
};

function Celula({ texto }: { texto: string }) {
  const vazio = texto === 'sem dado';
  return <td className={`px-3 py-2 text-right tabular-nums ${vazio ? 'text-muted-foreground/60' : ''}`}>{texto}</td>;
}

export function TabelaPosts({ linhas }: { linhas: LinhaPost[] }) {
  if (linhas.length === 0) {
    return <p className="text-sm text-muted-foreground">Nenhum post publicado nos últimos 30 dias.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
      <table className="w-full min-w-[860px] text-xs">
        <thead>
          <tr className="border-b border-foreground/10 bg-muted/40 text-left uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2 font-medium">Publicado</th>
            <th className="px-3 py-2 font-medium">Rede · formato</th>
            <th className="px-3 py-2 text-right font-medium">24 h</th>
            <th className="px-3 py-2 text-right font-medium">7 d</th>
            <th className="px-3 py-2 text-right font-medium">Agora</th>
            <th className="px-3 py-2 text-right font-medium">Alcance</th>
            <th className="px-3 py-2 text-right font-medium">Envios ÷ alcance</th>
            <th className="px-3 py-2 text-right font-medium">Salv. ÷ alcance</th>
            <th className="px-3 py-2 text-right font-medium">Tempo médio</th>
            <th className="px-3 py-2 text-right font-medium">% assistida</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr
              key={l.publicationId}
              title={`Curtidas: ${formatarNumero(l.curtidas)} · Comentários: ${formatarNumero(l.comentarios)}`}
              className="border-b border-foreground/5 last:border-0 hover:bg-muted/30"
            >
              <td className="whitespace-nowrap px-3 py-2">
                {l.link ? (
                  <a href={l.link} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    {formatarDataHoraBrt(l.publicadoEm)}
                  </a>
                ) : (
                  formatarDataHoraBrt(l.publicadoEm)
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2">
                {l.rede} · {FORMATO[l.formato] ?? l.formato}
              </td>
              <Celula texto={formatarNumero(l.views24h)} />
              <Celula texto={formatarNumero(l.views7d)} />
              <Celula texto={formatarNumero(l.viewsAgora)} />
              <Celula texto={formatarNumero(l.alcance)} />
              <Celula texto={formatarPorcentagem(razao(l.envios, l.alcance))} />
              <Celula texto={formatarPorcentagem(razao(l.salvamentos, l.alcance))} />
              <Celula texto={l.tempoMedioMs == null ? 'sem dado' : `${formatarNumero(l.tempoMedioMs / 1000, 1)} s`} />
              <Celula
                texto={formatarPorcentagem(razao(l.tempoMedioMs, l.duracaoS != null ? l.duracaoS * 1000 : null))}
              />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-3 py-2 text-[11px] text-muted-foreground">
        24 h e 7 d são os retratos fixos (publication_metric_snapshots); carrossel mostra o alcance. Passe o mouse na
        linha para ver curtidas e comentários.
      </p>
    </div>
  );
}
