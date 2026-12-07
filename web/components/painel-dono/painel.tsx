import { PageHeader } from '@/components/page-header';
import { Bloco, Numero } from '@/components/painel-dono/bloco';
import { BarraMeta } from '@/components/painel-dono/barra-meta';
import { TabelaPosts } from '@/components/painel-dono/tabela-posts';
import { Erros, Feed } from '@/components/painel-dono/feed';
import {
  JANELA_LIGADO_HORAS,
  METAS,
  formatarDataHoraBrt,
  formatarNumero,
  formatarPorcentagem,
  type MetaSemana,
} from '@/lib/painel-dono/calculos';
import type { Bloco as BlocoDados, PainelDono } from '@/lib/painel-dono/consultas';

// ============================================================
// P-0010 — a tela do painel do dono, na ordem da spec §5: dinheiro → metas →
// seguidores → posts e resultado → robô → feed → erros → regras da marca →
// afiliados e cliques → loop, grupos e séries → fila da equipe.
// Recebe os dados prontos (a página lê; este componente só desenha).
// ============================================================

const meta = <T,>(b: BlocoDados<T>) => ({
  estado: b.estado,
  fonte: b.fonte,
  coletadoEm: b.coletadoEm,
  motivo: b.motivo,
  rotuloEstado: b.rotuloEstado,
});

const META_SEMANA: Record<MetaSemana, string> = {
  sim: 'sim: pelo menos 1 post acima de 3x',
  nao: 'não: nenhum post acima de 3x',
  parcial: 'parcial: nenhum acima de 3x, e há posts sem base',
  sem_dado: 'sem dado',
};

const DIA: Record<string, string> = { dom: 'domingo', seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado' };

function Titulo({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
      <span className="flex size-6 items-center justify-center rounded-full bg-muted text-xs">{n}</span>
      {children}
    </h2>
  );
}

const vezes = (m: number | null) => (m == null ? 'sem base' : `${formatarNumero(m, 1)}x`);

export function PainelDonoView({ painel }: { painel: PainelDono }) {
  const p = painel;
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Interno"
        title="Painel do dono"
        description={`Só leitura · suas contas · gerado em ${formatarDataHoraBrt(p.geradoEm)} (horário de Brasília)`}
      />

      {p.falhaGeral && (
        <p className="rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-700 ring-1 ring-red-500/30 dark:text-red-300">
          {p.falhaGeral}
        </p>
      )}

      {/* 1. Faixa do dinheiro */}
      <section className="space-y-3">
        <Titulo n={1}>Dinheiro</Titulo>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Bloco codigo="D5" titulo="ROI" meta={meta(p.d5)} />
          <Bloco codigo="D1" titulo="Receita (gerada | recebida)" meta={meta(p.d1)} />
          <Bloco codigo="D4" titulo="Custos do mês" meta={meta(p.d4)}>
            <Numero valor={p.d4.valor?.texto ?? null} />
          </Bloco>
          <Bloco codigo="D6" titulo="Receita por mil visualizações" meta={meta(p.d6)}>
            {p.d6.valor && (
              <p className="text-xs text-muted-foreground">
                Visualizações no mês: {formatarNumero(p.d6.valor.visualizacoesMes)}
              </p>
            )}
          </Bloco>
        </div>
      </section>

      {/* 2. Metas */}
      <section className="space-y-3">
        <Titulo n={2}>Metas até 03/03/2027</Titulo>
        <Bloco codigo="D7" titulo="Progresso das 3 metas" meta={meta(p.d7)}>
          {p.d7.valor && (
            <div className="grid gap-6 lg:grid-cols-3">
              <BarraMeta
                titulo={METAS.financeira.titulo}
                estado={p.d7.valor.financeira.estado}
                atual={null}
                minimo={METAS.financeira.minimo}
                alvo={METAS.financeira.alvo}
                excelente={METAS.financeira.excelente}
                textos={{ minimo: METAS.financeira.minimoTexto, alvo: 'R$ 500', excelente: 'R$ 1.500' }}
                detalhe={p.d7.valor.financeira.motivo}
              />
              <BarraMeta
                titulo={METAS.audiencia.titulo}
                estado={p.d7.valor.audiencia.estado}
                rotuloEstado={p.d7.valor.audiencia.rotulo ?? undefined}
                atual={p.d7.valor.audiencia.atual}
                minimo={METAS.audiencia.minimo}
                alvo={METAS.audiencia.alvo}
                excelente={METAS.audiencia.excelente}
                textos={{ minimo: '1.500', alvo: '5.000', excelente: '10.000' }}
                detalhe={
                  p.d7.valor.audiencia.ritmo ? (
                    <>
                      <p>
                        Ritmo necessário: {formatarNumero(p.d7.valor.audiencia.ritmo.ritmoNecessario)} por semana (
                        {formatarNumero(p.d7.valor.semanasQueFaltam, 1)} semanas)
                      </p>
                      <p>
                        Projeção no ritmo das últimas 4 semanas:{' '}
                        {p.d7.valor.audiencia.ritmo.projecao == null
                          ? 'sem dado (falta o retrato de 28 dias atrás)'
                          : formatarNumero(p.d7.valor.audiencia.ritmo.projecao)}
                      </p>
                    </>
                  ) : (
                    'sem dado'
                  )
                }
              />
              <BarraMeta
                titulo={METAS.maquina.titulo}
                estado={p.d7.valor.maquina.estado}
                atual={null}
                textos={{
                  minimo: METAS.maquina.minimoTexto,
                  alvo: METAS.maquina.alvoTexto,
                  excelente: METAS.maquina.excelenteTexto,
                }}
                detalhe={
                  <>
                    <p>Meta da semana: {META_SEMANA[p.d7.valor.maquina.metaSemana]}</p>
                    {p.d7.valor.maquina.motivo && <p>{p.d7.valor.maquina.motivo}</p>}
                  </>
                }
              />
            </div>
          )}
        </Bloco>
      </section>

      {/* 3. Seguidores */}
      <section className="space-y-3">
        <Titulo n={3}>Seguidores</Titulo>
        <Bloco codigo="D8" titulo="Seguidores somados e por rede" meta={meta(p.d8)}>
          {p.d8.valor && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-6">
                <Numero
                  valor={p.d8.valor.soma.total == null ? null : formatarNumero(p.d8.valor.soma.total)}
                  legenda={p.d8.valor.soma.rotulo ?? 'soma de todas as redes'}
                />
                <Numero
                  valor={p.d8.valor.ganho7dSoma == null ? null : `${p.d8.valor.ganho7dSoma >= 0 ? '+' : ''}${formatarNumero(p.d8.valor.ganho7dSoma)}`}
                  legenda="ganho em 7 dias"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {p.d8.valor.redes.map((r) => (
                  <div key={r.rede} className="rounded-lg bg-muted/40 p-3 ring-1 ring-foreground/5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{r.rede}</p>
                    <p className={`font-heading text-xl font-bold ${r.ultimo == null ? 'text-muted-foreground' : ''}`}>
                      {r.ultimo == null ? 'sem dado' : formatarNumero(r.ultimo)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {r.ultimo == null
                        ? 'nenhum retrato de seguidores'
                        : `7 d: ${r.ganho7d == null ? 'sem dado' : (r.ganho7d >= 0 ? '+' : '') + formatarNumero(r.ganho7d)} · ${r.dias} dias de retrato · último ${r.ultimaData}`}
                    </p>
                    <Linha serie={r.serie.slice(-30).map((s) => s.followers)} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </Bloco>
      </section>

      {/* 4. Outliers e primeiras 24 h */}
      <section className="space-y-3">
        <Titulo n={4}>Posts acima de 3x e primeiras 24 h</Titulo>
        <div className="grid gap-4 lg:grid-cols-2">
          <Bloco codigo="D9" titulo="Posts acima de 3x a mediana" meta={meta(p.d9)}>
            {p.d9.valor && (
              <div className="space-y-2">
                <p>
                  Meta da semana: <span className="font-semibold">{META_SEMANA[p.d9.valor.metaSemana]}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.d9.valor.avaliados} post(s) com retrato de 7 d em 30 dias · {p.d9.valor.semBase} sem base ·
                  retratos: {p.d9.valor.retratos7dPorRede.map((r) => `${r.rede} ${r.total}`).join(', ') || 'nenhum'}
                </p>
                {p.d9.valor.outliers.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhum post acima de 3x (e de 300) nos últimos 30 dias.</p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {p.d9.valor.outliers.map((o) => (
                      <li key={`${o.publicationId}-${o.rede}`}>
                        {formatarDataHoraBrt(o.publicadoEm)} · {o.rede} · {o.formato} ·{' '}
                        <span className="font-semibold">{vezes(o.comparacao.multiplo)}</span> (
                        {formatarNumero(o.comparacao.valor)}, base: {o.comparacao.base})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Bloco>
          <Bloco codigo="A4" titulo="Posts nas primeiras 24 h" meta={meta(p.a4)}>
            {p.a4.valor && (
              <div className="space-y-2 text-xs">
                <p className="text-muted-foreground">
                  Retratos de 24 h: {p.a4.valor.retratos24hPorRede.map((r) => `${r.rede} ${r.total}`).join(', ') || 'nenhum'}
                </p>
                {p.a4.valor.posts.map((o) => (
                  <p key={`${o.publicationId}-${o.rede}`}>
                    {formatarDataHoraBrt(o.publicadoEm)} · {o.rede} · {o.formato} · {vezes(o.comparacao.multiplo)} ·{' '}
                    <span className="font-semibold">
                      {o.sinal === 'sinal_precoce' ? 'sinal precoce' : o.sinal === 'risco' ? 'risco' : o.sinal === 'sem_base' ? 'sem base' : 'normal'}
                    </span>
                  </p>
                ))}
              </div>
            )}
          </Bloco>
        </div>
      </section>

      {/* 5. Posts e resultado */}
      <section className="space-y-3">
        <Titulo n={5}>Posts e resultado (30 dias)</Titulo>
        <Bloco codigo="Posts" titulo="Retratos de 24 h e 7 d, envios, salvamentos e retenção" meta={meta(p.posts)}>
          {p.posts.valor && <TabelaPosts linhas={p.posts.valor} />}
        </Bloco>
        <div className="grid gap-4 md:grid-cols-3">
          <Bloco codigo="D11" titulo="Envios ÷ alcance" meta={meta(p.d11)}>
            {p.d11.valor && (
              <div className="space-y-1">
                <p>
                  Instagram: <b>{formatarPorcentagem(p.d11.valor.medianaInstagram, 2)}</b>{' '}
                  <span className="text-xs text-muted-foreground">(mediana, {p.d11.valor.postsInstagram} posts)</span>
                </p>
                <p>
                  Threads: <b>{formatarPorcentagem(p.d11.valor.medianaThreads, 2)}</b>{' '}
                  <span className="text-xs text-muted-foreground">({p.d11.valor.enviosThreads} envios)</span>
                </p>
              </div>
            )}
          </Bloco>
          <Bloco codigo="D12" titulo="Salvamentos ÷ alcance" meta={meta(p.d12)}>
            {p.d12.valor && (
              <div className="space-y-1">
                <p>
                  Carrossel: <b>{formatarPorcentagem(p.d12.valor.medianaCarrossel, 2)}</b>
                </p>
                <p className="text-xs text-muted-foreground">
                  Reel {formatarPorcentagem(p.d12.valor.medianaReel, 2)} · geral{' '}
                  {formatarPorcentagem(p.d12.valor.medianaGeral, 2)} · {p.d12.valor.posts} posts
                </p>
              </div>
            )}
          </Bloco>
          <Bloco codigo="D10" titulo="Retenção" meta={meta(p.d10)}>
            {p.d10.valor && (
              <ul className="space-y-1 text-xs">
                {p.d10.valor.grupos.map((g) => (
                  <li key={`${g.rede}-${g.formato}`}>
                    {g.rede} · {g.formato}:{' '}
                    <b>{g.medianaMs == null ? 'sem dado' : `${formatarNumero(g.medianaMs / 1000, 1)} s`}</b> ·{' '}
                    {formatarPorcentagem(g.medianaAssistida)} assistida ({g.n})
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </div>
      </section>

      {/* 6. Status do robô */}
      <section className="space-y-3">
        <Titulo n={6}>O robô e o próximo post</Titulo>
        <Bloco codigo="A1" titulo="Status da automação" meta={meta(p.a1)}>
          {p.a1.valor && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-6">
                <Numero
                  valor={p.a1.valor.ligado ? 'ligado' : 'parado'}
                  legenda={`conta ativa e rodada do robô nas últimas ${JANELA_LIGADO_HORAS} h`}
                />
                <Numero valor={formatarDataHoraBrt(p.a1.valor.ultimaAcao)} legenda="última ação" />
                <Numero
                  valor={
                    p.a1.valor.proximoPost
                      ? `${formatarDataHoraBrt(p.a1.valor.proximoPost.quando)}`
                      : 'nenhum com horário'
                  }
                  legenda={p.a1.valor.proximoPost ? `próximo post · ${p.a1.valor.proximoPost.rede}` : 'próximo post'}
                />
                <Numero valor={formatarNumero(p.a1.valor.pendentes)} legenda="esperando aprovação" />
              </div>
              {!p.a1.valor.proximoPost && p.a1.valor.proximasVagas.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Próximas vagas da grade:{' '}
                  {p.a1.valor.proximasVagas.map((v) => `${v.rede} ${DIA[v.dia] ?? v.dia} (${v.vaga})`).join(' · ')}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                7 dias: {p.a1.valor.rodadas7d} rodadas · {p.a1.valor.vagasPlanejadas7d} vagas planejadas ·{' '}
                {p.a1.valor.vagasEnfileiradas7d} enfileiradas · {p.a1.valor.rodadasPuladas7d} rodadas puladas · última
                rodada {formatarDataHoraBrt(p.a1.valor.ultimaRodada)}
              </p>
              <ul className="flex flex-wrap gap-2 text-xs">
                {p.a1.valor.contas.map((c) => (
                  <li key={c.id} className="rounded-full bg-muted px-2.5 py-1 ring-1 ring-foreground/5">
                    {c.rede} {c.usuario ? `@${c.usuario}` : ''} · {c.ativa ? 'ativa' : 'inativa'} · {c.modo}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Bloco>
      </section>

      {/* 7. Feed */}
      <section className="space-y-3">
        <Titulo n={7}>Feed de atividade (7 dias)</Titulo>
        <Bloco codigo="A2" titulo="O que publicou, enfileirou e o radar" meta={meta(p.a2)}>
          {p.a2.valor && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Publicados: {p.a2.valor.publicados7d} em 7 d · {p.a2.valor.publicados30d} em 30 d ·{' '}
                {p.a2.valor.publicadosTotal} no total · Vagas:{' '}
                {p.a2.valor.vagasPorLane.map((l) => `${l.lane} ${l.total}`).join(', ') || 'nenhuma'} · Radar:{' '}
                {p.a2.valor.radar.rodadas} rodadas, {p.a2.valor.radar.achados} achados, {p.a2.valor.radar.inseridos}{' '}
                inseridos, {p.a2.valor.radar.erros} erros · Marcas: linha {p.a2.valor.marcas.linha}, molde{' '}
                {p.a2.valor.marcas.molde}, série {p.a2.valor.marcas.serie}, semente {p.a2.valor.marcas.semente}
              </p>
              <Feed eventos={p.a2.valor.eventos} />
            </div>
          )}
        </Bloco>
      </section>

      {/* 8. Erros */}
      <section className="space-y-3">
        <Titulo n={8}>Erros do robô</Titulo>
        <Bloco codigo="Erros" titulo="Falhas por rede e alertas" meta={meta(p.erros)}>
          {p.erros.valor && <Erros valor={p.erros.valor} />}
        </Bloco>
      </section>

      {/* 9. Regras da marca */}
      <section className="space-y-3">
        <Titulo n={9}>Conferência das regras da marca</Titulo>
        <Bloco codigo="A3" titulo="Conferência das regras da marca" meta={meta(p.a3)}>
          {p.a3.valor && (
            <div className="space-y-1 text-xs">
              <p>
                Posts da semana: {p.a3.valor.postsSemana} · com conferência: {p.a3.valor.comConferencia} · ok:{' '}
                {p.a3.valor.conferenciaOk}
              </p>
              <p>
                Rótulo de IA:{' '}
                {p.a3.valor.rotuloIa.map((r) => `${r.total} ${r.resultado}`).join(', ') || 'nenhum conferido'}
              </p>
            </div>
          )}
        </Bloco>
      </section>

      {/* 10. Afiliados e cliques */}
      <section className="space-y-3">
        <Titulo n={10}>Afiliados e cliques</Titulo>
        <div className="grid gap-4 md:grid-cols-2">
          <Bloco codigo="D2" titulo="Receita por programa de afiliado" meta={meta(p.d2)} />
          <Bloco codigo="D3" titulo="Cliques e conversões por post" meta={meta(p.d3)}>
            {p.d3.valor && (
              <div className="space-y-1">
                <Numero valor={formatarNumero(p.d3.valor.cliquesTotal)} legenda="cliques no total" />
                <p className="text-xs text-muted-foreground">{p.d3.valor.postsComLink} post(s) com link rastreado</p>
                {p.d3.valor.porPost.map((c) => (
                  <p key={c.shortCode} className="text-xs">
                    /r/{c.shortCode}: {c.cliques}
                  </p>
                ))}
              </div>
            )}
          </Bloco>
        </div>
      </section>

      {/* 11. Loop, grupos e séries */}
      <section className="space-y-3">
        <Titulo n={11}>Loop, grupos e séries</Titulo>
        <div className="grid gap-4 md:grid-cols-3">
          <Bloco codigo="D14" titulo="Feed do loop" meta={meta(p.d14)}>
            {p.d14.valor && (
              <ul className="space-y-1 text-xs">
                {p.d14.valor.mudancas.length === 0 && <li className="text-muted-foreground">Nenhuma mudança.</li>}
                {p.d14.valor.mudancas.map((m, i) => (
                  <li key={`${m.quando}-${i}`}>
                    {formatarDataHoraBrt(m.quando)} · {m.rede} · <b>{m.chave}</b>
                    {m.regra ? ` · ${m.regra}` : ''}
                    {m.numero ? ` · ${m.numero}` : ''} · {m.quem}
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
          <Bloco codigo="D13" titulo="Desempenho por grupo" meta={meta(p.d13)}>
            {p.d13.valor && (
              <div className="space-y-1 text-xs">
                <p className="text-muted-foreground">
                  Com linha: {p.d13.valor.comLinha} · com molde: {p.d13.valor.comMolde}
                </p>
                {p.d13.valor.porFormato.map((g) => (
                  <p key={g.grupo}>
                    {g.grupo}: {vezes(g.mediana)} ({g.n})
                  </p>
                ))}
                {p.d13.valor.porHora.length > 0 && (
                  <p className="text-muted-foreground">
                    Por hora: {p.d13.valor.porHora.map((g) => `${g.grupo} ${vezes(g.mediana)}`).join(' · ')}
                  </p>
                )}
              </div>
            )}
          </Bloco>
          <Bloco codigo="D15" titulo="Séries" meta={meta(p.d15)}>
            {p.d15.valor && p.d15.valor.series.length > 0 && (
              <ul className="space-y-1 text-xs">
                {p.d15.valor.series.map((s) => (
                  <li key={s.nome}>
                    {s.nome}: {s.episodios} episódio(s), último nº {s.ultimoEpisodio ?? 'sem dado'}
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </div>
      </section>

      {/* 12. Fila da equipe */}
      <section className="space-y-3">
        <Titulo n={12}>Fila da equipe</Titulo>
        <Bloco codigo="A5" titulo="Fila do que espera o dono" meta={meta(p.a5)} />
      </section>
    </div>
  );
}

/** Linha do tempo mínima (SVG puro, sem biblioteca). Menos de 2 pontos = nada. */
function Linha({ serie }: { serie: number[] }) {
  if (serie.length < 2) return null;
  const min = Math.min(...serie);
  const max = Math.max(...serie);
  const amp = max - min || 1;
  const pontos = serie
    .map((v, i) => `${(i / (serie.length - 1)) * 100},${28 - ((v - min) / amp) * 24}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-2 h-8 w-full" aria-hidden>
      <polyline points={pontos} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-iris" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
