import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { commentDrafts } from '@/db/schema';
import { eq, and, desc, gte } from 'drizzle-orm';
import { MessageCircle, Lightbulb } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { AutoRefresh } from '@/components/auto-refresh';
import { CommentDraftCard } from '@/components/comment-draft-card';

// ============================================================
// M-182 — PAUTA DE COMENTÁRIOS (/engajar).
//
// Peça central da rotina diária de crescimento do fundador (~10 min):
//   1) O motor monta a lista de posts em alta do nicho + rascunho de comentário.
//   2) O fundador abre a pauta aqui, lê, edita o rascunho e clica "Copiar e abrir".
//   3) Ele cola o comentário MANUALMENTE na rede.
//
// MANDATO DO FUNDADOR: crescer o perfil via engajamento genuíno — comentários
// que agregam viram visitas ao perfil. Automação de comentário é PROIBIDA pela
// Meta (shadowban): o Postador NUNCA comenta por ele. Esta tela é uma pauta.
// ============================================================

// Janela de "já usados hoje" — últimas 24 horas.
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export default async function EngajarPage() {
  // Layout já valida a sessão; só relemos pra pegar o userId.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  const [newDrafts, usedToday] = await Promise.all([
    // Rascunhos 'new' do usuário: mais recentes primeiro, depois por engajamento.
    // O motor já os prioriza por relevância, mas discoveredAt + sourceLikes
    // dão um desempate natural (post mais curtido do dia primeiro).
    db
      .select()
      .from(commentDrafts)
      .where(
        and(
          eq(commentDrafts.userId, userId),
          eq(commentDrafts.status, 'new'),
        ),
      )
      .orderBy(desc(commentDrafts.discoveredAt)),

    // Seção "Já usados hoje" — feedback de progresso da rotina diária.
    db
      .select()
      .from(commentDrafts)
      .where(
        and(
          eq(commentDrafts.userId, userId),
          eq(commentDrafts.status, 'used'),
          gte(commentDrafts.usedAt, new Date(Date.now() - ONE_DAY_MS)),
        ),
      )
      .orderBy(desc(commentDrafts.usedAt))
      .limit(10),
  ]);

  const hasNewDrafts = newDrafts.length > 0;

  return (
    <div className="space-y-6">
      {/* Atualiza a lista automaticamente enquanto a pauta é montada no motor. */}
      <AutoRefresh />

      <PageHeader
        eyebrow="Crescimento"
        title="Pauta de comentários"
        description="Posts em alta do nicho + rascunho pronto. Você edita, copia e comenta na rede — o Postador nunca comenta por você."
      />

      {/* Regra de ouro — sempre visível, curta, direta.
          Comentário que agrega = visita ao perfil. "top!" = invisível. */}
      <div className="rounded-xl border border-iris/30 bg-iris/[0.05] p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-iris/15 text-iris">
            <Lightbulb className="size-4" />
          </span>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <strong className="font-medium text-foreground">
              Comentário que vira visita ao perfil:
            </strong>{' '}
            adicione algo genuíno ao post — uma perspectiva, um dado, uma
            experiência real. Nunca &ldquo;top!&rdquo;, nunca o seu @. Quem
            lê e se interessa vai até o seu perfil por conta própria.
          </p>
        </div>
      </div>

      {/* Empty-state honesto: a pauta roda de manhã via motor agendado. */}
      {!hasNewDrafts && (
        <div className="rounded-xl border border-dashed bg-card/50 p-8 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <MessageCircle className="size-6" />
          </div>
          <h3 className="mt-4 font-heading text-lg font-bold">
            A pauta de hoje ainda não foi montada
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            O motor descobre posts em alta do nicho toda manhã e prepara os
            rascunhos aqui. Enquanto isso, explore posts recentes no Instagram
            ou no X e interaja de forma orgânica.
          </p>
        </div>
      )}

      {/* Lista de rascunhos novos — a pauta do dia. */}
      {hasNewDrafts && (
        <div className="space-y-3">
          {newDrafts.map((draft) => (
            <CommentDraftCard key={draft.id} draft={draft} />
          ))}
        </div>
      )}

      {/* Seção compacta "Já usados hoje" — feedback de progresso da rotina.
          Discreta, sem ações — é só um termômetro do dia. */}
      {usedToday.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Já usados hoje ({usedToday.length})
          </p>
          <ul className="divide-y rounded-lg border bg-card/50">
            {usedToday.map((d) => (
              <li
                key={d.id}
                className="flex items-center gap-3 px-4 py-2.5 text-sm"
              >
                <MessageCircle className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {d.sourceAuthor
                    ? `${d.sourceAuthor} — `
                    : ''}
                  {d.sourceTitle ?? d.sourceUrl}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  comentado ✓
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
