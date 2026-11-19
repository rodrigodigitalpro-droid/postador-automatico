import { getSessionCached } from '@/lib/session';
import { db } from '@/lib/db';
import { viralCandidates, socialAccounts, publications } from '@/db/schema';
import { eq, and, desc, gte, inArray } from 'drizzle-orm';
import { Radar, Flame } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { AutoRefresh } from '@/components/auto-refresh';
import { hasRadarCandidateInFlight } from '@/lib/auto-refresh-policy';
import { isRadarOwner as checkRadarOwner } from '@/lib/radar-owner';
import {
  ViralCandidateCard,
  AddManualCandidateForm,
  ScanNowButton,
} from '@/components/viral-candidate-card';

// ============================================================
// M-111 — RADAR DE VIRAIS (página de curadoria).
//
// A vitrine onde o fundador aprova post a post: lista os candidatos 'new'
// (ordenados por score) que o radar descobriu (Reddit/YouTube — de graça), mais
// uma seção compacta dos que já foram "enviados pra fila" (used) nos últimos 7d.
//
// SEGURANÇA EDITORIAL: nada publica daqui. Montar um reel só DISPARA a montagem;
// o resultado entra na fila do dashboard como 'pending' pra aprovação humana.
//
// GATE (honesto): o radar v1 roda só pro FUNDADOR (env VIRAL_RADAR_USER_ID, no
// motor). A página é visível pra todos, mas quem não é o dono do radar vê um
// empty-state genérico "em breve" — SEM expor o env nem afirmar quem tem acesso.
// ============================================================

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export default async function RadarPage() {
  // Layout já valida a sessão; aqui só relemos pra pegar o userId.
  const session = (await getSessionCached())!;
  const userId = session.user.id;

  // Dono do radar (v1: só o fundador). Comparação server-only — o valor do env
  // NUNCA é enviado ao cliente nem exibido; só decide o que renderizar.
  // W-46 — checagem única em lib/radar-owner (a mesma que barra scanRadarNow).
  const isRadarOwner = checkRadarOwner(userId);

  // Candidatos 'new' do usuário, mais recentes primeiro (M-111 #1 — viral tem
  // prazo de validade: o que o radar achou HOJE vale mais que o recorde de
  // ontem). Falhos entram junto — o card mostra o fail_reason e só deixa
  // descartar.
  // M-128 — a query de contas ativas saiu junto com o seletor de destino: o
  // reel publica nas redes-padrão da conta âncora, resolvidas no server.
  const [newCandidates, sentToQueue] = await Promise.all([
    db
      .select()
      .from(viralCandidates)
      .where(
        and(
          eq(viralCandidates.userId, userId),
          inArray(viralCandidates.status, ['new', 'failed']),
        ),
      )
      // Mais recentes primeiro; desempate por score DESC.
      .orderBy(desc(viralCandidates.discoveredAt), desc(viralCandidates.score)),
    // Seção compacta "Enviados pra fila": os 'used' dos últimos 7 dias.
    // M-153 — JOIN com publications: o item ACOMPANHA o destino do post — se
    // foi EXCLUÍDO da fila, some daqui também (queixa real: "tá na fila há
    // dias e não há nada pra eliminar isso"); se está pending/publicado, o
    // status aparece. Excluir o post no dashboard é o jeito de limpar.
    db
      .select({
        candidate: viralCandidates,
        pubStatus: publications.status,
        pubId: publications.id,
      })
      .from(viralCandidates)
      .leftJoin(
        publications,
        eq(publications.id, viralCandidates.usedPublicationId),
      )
      .where(
        and(
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.status, 'used'),
          gte(viralCandidates.discoveredAt, new Date(Date.now() - SEVEN_DAYS_MS)),
        ),
      )
      .orderBy(desc(viralCandidates.discoveredAt))
      .limit(20),
  ]);

  // M-153 — post excluído da fila (JOIN sem match) → item sai da lista.
  const sentToQueueAlive = sentToQueue.filter((r) => r.pubId !== null);
  const PUB_STATUS_LABEL: Record<string, string> = {
    pending: 'aguardando sua aprovação na fila',
    approved: 'aprovado — aguardando o horário',
    publishing: 'publicando…',
    published: 'publicado ✓',
    failed: 'falhou ao publicar — ver na fila',
    draft: 'rascunho na fila',
    regenerating: 'regenerando…',
  };

  const hasCandidates = newCandidates.length > 0;

  return (
    <div className="space-y-6">
      {/* Repõe a lista sozinha quando a descoberta/montagem termina na nuvem
          (mesmo padrão do dashboard/roteiros), sem F5.
          W-60 — 15 s enquanto a frase da IA de um candidato recente não chegou. */}
      <AutoRefresh inFlight={hasRadarCandidateInFlight(newCandidates)} />

      <PageHeader
        eyebrow="Creator Studio"
        title="Radar de virais"
        description="Vídeos de IA em alta prontos pra você recontextualizar em reel — você aprova cada um antes de qualquer coisa ir pra fila."
      />

      {/* Explicação de 1 parágrafo do que é o radar (sempre visível — contexto
          honesto pra qualquer visitante da página). */}
      <div className="rounded-xl border border-iris/30 bg-iris/[0.05] p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-iris/15 text-iris">
            <Radar className="size-4" />
          </span>
          <p className="text-sm leading-relaxed text-muted-foreground">
            O radar vasculha vídeos de IA que estão viralizando (Reddit, YouTube)
            e traz os candidatos pra cá. Você escreve a frase de
            recontextualização, manda montar, e o reel entra na{' '}
            <strong className="font-medium text-foreground">
              fila de aprovação do dashboard como pendente
            </strong>{' '}
            — nada é publicado sem o seu OK, e a fonte é sempre creditada na
            legenda quando dá pra identificar.
          </p>
        </div>
      </div>

      {/* Fundador cola links que encontrou (só pra quem roda o radar).
          M-155 — + varredura SOB DEMANDA ("Vasculhar agora"). */}
      {isRadarOwner && (
        <div className="flex flex-col gap-3">
          <AddManualCandidateForm />
          <div className="flex items-center gap-3">
            <ScanNowButton />
            <p className="text-xs text-muted-foreground">
              Dispara a busca por virais novos agora (além da varredura diária
              automática) — resultados em ~1 minuto.
            </p>
          </div>
        </div>
      )}

      {/* EMPTY-STATE honesto: sem candidatos. Para o dono do radar, texto que
          reflete "ainda não achou nada"; para os demais, "em breve" genérico —
          nunca expõe o env nem afirma quem tem o radar ligado. */}
      {!hasCandidates && (
        <div className="rounded-xl border border-dashed bg-card/50 p-8 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Flame className="size-6" />
          </div>
          {isRadarOwner ? (
            <>
              <h3 className="mt-4 font-heading text-lg font-bold">
                Nenhum candidato agora
              </h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                O radar ainda não encontrou vídeos virais novos. Ele roda de
                tempos em tempos — volte mais tarde, ou cole um link acima que
                você mesmo achou.
              </p>
            </>
          ) : (
            <>
              <h3 className="mt-4 font-heading text-lg font-bold">
                O radar ainda não está ligado pra sua conta
              </h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                A descoberta automática de virais está em breve. Assim que ela
                for liberada pra você, os candidatos aparecem aqui pra você
                aprovar um a um.
              </p>
            </>
          )}
        </div>
      )}

      {/* Lista de candidatos 'new' (+ falhos) — a fila de triagem. */}
      {hasCandidates && (
        <div className="space-y-3">
          {newCandidates.map((candidate) => (
            // M-128 — sem seletor de conta: o reel publica nas redes
            // conectadas/padrão, igual ao post diário (server resolve).
            <ViralCandidateCard key={candidate.id} candidate={candidate} />
          ))}
        </div>
      )}

      {/* Seção compacta "Enviados pra fila" (used, 7d) — rastreabilidade do que
          já virou post. M-153: o item segue o DESTINO real (status do post) e
          some quando o post é excluído da fila. */}
      {sentToQueueAlive.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Enviados pra fila (últimos 7 dias)
          </p>
          <ul className="divide-y rounded-lg border bg-card/50">
            {sentToQueueAlive.map(({ candidate: c, pubStatus }) => (
              <li
                key={c.id}
                className="flex items-center gap-3 px-4 py-2.5 text-sm"
              >
                <Flame className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {c.title ?? c.sourceUrl}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {PUB_STATUS_LABEL[pubStatus ?? ''] ?? 'na fila do dashboard'}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Pra remover um item, exclua (ou aprove) o post correspondente na
            fila do dashboard — o radar acompanha.
          </p>
        </div>
      )}
    </div>
  );
}
