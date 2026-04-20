---
phase: 09-fila-de-conte-do
verified: 2026-04-20T12:00:00Z
status: gaps_found
score: 14/16 must-haves verified
overrides_applied: 0
gaps:
  - truth: "Usuário clica 'Regenerar', confirma no AlertDialog, e a card entra no estado skeleton"
    status: failed
    reason: "useOptimistic chamado sem o segundo argumento obrigatório (updater function). Ao chamar updateOptimistic(newState), o React recebe 'newState' como 'action' e sem a função updater o comportamento é indefinido — pode falhar silenciosamente ou lançar exceção em React 19 strict mode. O estado skeleton depende dessa chamada estar funcional."
    artifacts:
      - path: "web/components/publication-card.tsx"
        issue: "Linha 83-85: useOptimistic<OptimisticState>({ ... }) chamado com apenas 1 argumento. Assinatura correta exige (_currentState, nextState) => nextState como segundo argumento."
    missing:
      - "Corrigir useOptimistic: const [optimistic, updateOptimistic] = useOptimistic({ status: publication.status as PublicationStatus, caption: publication.caption }, (_currentState: OptimisticState, nextState: OptimisticState): OptimisticState => nextState)"
  - truth: "Server Action `requestRegeneration` valida sessão, ownership, verifica limite do plano e lança erro se atingido"
    status: partial
    reason: "A lógica de validação está correta, mas a verificação de limite + incremento do contador são operações sequenciais sem transação ou row-level lock. Duas chamadas concorrentes (double-click, duas abas) podem ambas passar pela verificação de limite e ambas incrementar o contador, permitindo que o limite seja ultrapassado. CR-01 do code review documenta isso exatamente."
    artifacts:
      - path: "web/app/(dashboard)/actions.ts"
        issue: "Linhas 161-195: reset, verificação de limite e incremento são três UPDATE statements separados sem db.transaction(). Race condition explorável por double-click ou múltiplas abas."
    missing:
      - "Envolver o reset + verificação de limite + incremento em db.transaction() com .for('update') no SELECT de socialAccounts para garantir atomicidade e prevenir race condition"
---

# Phase 09: Fila de Conteúdo — Verification Report

**Phase Goal:** Usuário vê o conteúdo gerado antes de publicar — com preview de imagem/legenda, opção de editar, solicitar nova geração ou aprovar para publicação automática
**Verified:** 2026-04-20T12:00:00Z
**Status:** gaps_found
**Re-verification:** No — initial verification

---

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Schema possui colunas `regenerationsUsedThisMonth` e `regenerationsResetAt` na tabela `social_accounts` | VERIFIED | `web/db/schema.ts:107-108` — `integer('regenerations_used_this_month').default(0).notNull()` e `timestamp('regenerations_reset_at')` presentes |
| 2 | drizzle-kit push aplicou as novas colunas ao banco Neon sem erros | VERIFIED | SUMMARY 09-01 confirma "Changes applied"; aceito pois verificação programática de DB remoto não é possível |
| 3 | Server Action `updateCaption` valida sessão, ownership e comprimento ≤ 2200 chars antes de persistir | VERIFIED | `web/app/(dashboard)/actions.ts:66-93` — `auth.api.getSession`, `updateCaptionSchema` com `max(2200)`, `getOwnedPublication` helper antes do UPDATE |
| 4 | Server Action `approvePublication` valida sessão e ownership antes de mudar status para 'approved' | VERIFIED | `web/app/(dashboard)/actions.ts:103-124` — `auth.api.getSession`, `getOwnedPublication`, UPDATE com `and(eq(publications.userId, userId))` |
| 5 | Server Action `requestRegeneration` valida sessão, ownership, verifica limite do plano e lança erro se atingido | PARTIAL | Lógica de validação presente e correta (linhas 134-209), mas race condition entre verificação de limite e incremento — sem transação atômica. Dois requests concorrentes podem ambos ultrapassar o limite (CR-01). |
| 6 | Rota `/api/seed` insere publicações de teste apenas em NODE_ENV=development | VERIFIED | `web/app/api/seed/route.ts:10-12` — `process.env.NODE_ENV !== 'development'` retorna 403 antes de qualquer query |
| 7 | Limite de regenerações reseta automaticamente quando `regenerationsResetAt` < início do mês atual | VERIFIED | `web/app/(dashboard)/actions.ts:161-172` — `startOfCurrentMonth()` em UTC, `needsReset` verifica `regenerationsResetAt < monthStart` e reseta contador |
| 8 | Dashboard `/dashboard` exibe a fila de publicações do usuário com preview de imagem e legenda | VERIFIED | `web/app/(dashboard)/dashboard/page.tsx` — Server Component busca `publications` e `socialAccounts` do banco via Drizzle ORM, passa como props ao `ContentQueue`; `PublicationCard` renderiza `publication.mediaUrl` e `optimistic.caption` |
| 9 | Usuário clica 'Editar' e a legenda fica editável inline na mesma card, sem navegação ou modal | VERIFIED | `web/components/publication-card.tsx:93-98` — `handleEditClick` muda `mode` para `'edit'`; JSX linhas 204-225 renderiza `Textarea` inline na card com caption atual |
| 10 | Usuário clica 'Salvar' e a legenda atualiza otimisticamente na tela enquanto a Server Action executa | VERIFIED | `publication-card.tsx:118-128` — `startTransition` + `updateOptimistic({ caption: trimmed })` chamado antes de `await updateCaption(...)`. Otimismo funcional apesar do CR-03 (updateOptimistic com estado simples funciona como passthrough no React 18) |
| 11 | Usuário clica 'Aprovar' e o status muda para 'aprovado' imediatamente (optimistic update) | VERIFIED | `publication-card.tsx:132-141` — `updateOptimistic({ status: 'approved', ... })` chamado dentro de `startTransition` antes de `await approvePublication(...)` |
| 12 | Usuário clica 'Regenerar', confirma no AlertDialog, e a card entra no estado skeleton | FAILED | `handleRegenerateConfirm` em `publication-card.tsx:146-162` chama `setMode('regenerating')` que ativa skeletons. Porém `useOptimistic` é chamado sem updater function (linha 83-85) — uso incorreto da API. Em React 19 strict mode pode lançar exceção antes de atingir o skeleton state. CR-03. |
| 13 | Abas 'Pendentes' / 'Aprovados' / 'Todos' filtram as cards no lado cliente sem requisição ao servidor | VERIFIED | `content-queue.tsx:46-51` — filtros `pendingPubs` e `approvedPubs` calculados client-side com `Array.filter()`; `Tabs` com Context API gerencia troca sem fetch |
| 14 | Estado vazio exibe mensagem com ícone Inbox quando não há publicações na aba ativa | VERIFIED | `content-queue.tsx:19-27` — `EmptyState` com `<Inbox>` ícone, renderizado por `renderList` quando `list.length === 0` |
| 15 | Estado vazio exibe mensagem 'Conecte sua conta' quando usuário não tem socialAccount | VERIFIED | `content-queue.tsx:37-44` — `hasNoSocialAccount` guard retorna `EmptyState` com `submessage="Conecte sua conta do Instagram..."` |
| 16 | Cards com status 'published' ou 'failed' são somente leitura (sem botões de ação) | VERIFIED | `publication-card.tsx:289` — `optimistic.status === 'published' \|\| optimistic.status === 'failed' ? null` — nenhum botão de ação renderizado para esses status |

**Score:** 14/16 truths verified (1 FAILED, 1 PARTIAL)

---

### Deferred Items

Nenhum — todos os itens não verificados são gaps reais sem evidência de cobertura em fases posteriores.

---

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `web/db/schema.ts` | Colunas regenerationsUsedThisMonth e regenerationsResetAt | VERIFIED | Linhas 107-108 confirmadas no arquivo |
| `web/app/(dashboard)/actions.ts` | Server Actions: updateCaption, approvePublication, requestRegeneration | VERIFIED | Todas as 3 funções exportadas com tipos de retorno, validação e ownership check |
| `web/app/api/seed/route.ts` | Rota GET para seed de dados de teste | VERIFIED | Arquivo existe, guard NODE_ENV presente, 5 publicações inseridas via `db.insert` |
| `web/components/publication-card.tsx` | Componente client com estados: view, edit, regenerating | VERIFIED | Exporta `PublicationCard`, usa `useOptimistic` (com bug CR-03), 3 modos implementados |
| `web/components/content-queue.tsx` | Componente client com filtro de abas e lista de cards | VERIFIED | Exporta `ContentQueue`, Tabs com 3 abas, EmptyState diferenciado |
| `web/app/(dashboard)/dashboard/page.tsx` | Server Component que busca publications do banco | VERIFIED | Usa `db.select().from(publications)` e `db.select().from(socialAccounts)`, passa props ao ContentQueue |
| `web/components/ui/tabs.tsx` | Componente Tabs shadcn | VERIFIED | Exporta TabsList, TabsTrigger, TabsContent com Context API |
| `web/components/ui/textarea.tsx` | Componente Textarea shadcn | VERIFIED | Exporta Textarea com forwardRef |
| `web/components/ui/alert-dialog.tsx` | Componente AlertDialog shadcn | VERIFIED | Exporta AlertDialogContent e demais partes |
| `web/components/ui/tooltip.tsx` | Componente Tooltip shadcn | VERIFIED | Exporta TooltipProvider, Tooltip, TooltipTrigger, TooltipContent |
| `web/components/ui/skeleton.tsx` | Componente Skeleton shadcn | VERIFIED | Exporta Skeleton com animate-pulse |

---

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `dashboard/page.tsx` | `content-queue.tsx` | props publications, regenerationsUsed, regenerationLimit, hasNoSocialAccount | WIRED | Linha 64-69: `<ContentQueue publications={userPublications} regenerationsUsed={regenerationsUsed} regenerationLimit={regenerationLimit} hasNoSocialAccount={hasNoSocialAccount} />` |
| `content-queue.tsx` | `publication-card.tsx` | props publication, regenerationsUsed, regenerationLimit | WIRED | Linha 60-65: `<PublicationCard key={pub.id} publication={pub} regenerationsUsed={regenerationsUsed} regenerationLimit={regenerationLimit} />` |
| `publication-card.tsx` | `actions.ts` | import updateCaption, approvePublication, requestRegeneration | WIRED | Linha 19: `import { updateCaption, approvePublication, requestRegeneration } from '@/app/(dashboard)/actions'`; usados nos handlers |
| `publication-card.tsx` | `React.useOptimistic` | optimistic state + caption update antes da Server Action | PARTIAL | `useOptimistic` presente (linha 83) mas sem updater function — uso incorreto da API. Funciona como passthrough no React 18 mas é undocumented behavior. |

---

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produz Dados Reais | Status |
|----------|---------------|--------|-------------------|--------|
| `dashboard/page.tsx` | `userPublications` | `db.select().from(publications).where(eq(publications.userId, userId)).orderBy(desc(publications.createdAt))` | Sim — query Drizzle com filtro de usuário | FLOWING |
| `dashboard/page.tsx` | `userSocialAccounts` | `db.select().from(socialAccounts).where(eq(socialAccounts.userId, userId))` | Sim — query Drizzle | FLOWING |
| `dashboard/page.tsx` | `regenerationsUsed` | `primaryAccount?.regenerationsUsedThisMonth ?? 0` | Sim — campo do banco passado via prop | FLOWING |
| `publication-card.tsx` | `optimistic.caption` | `useOptimistic` inicializado com `publication.caption` da prop | Sim — dado real do banco via Server Component prop | FLOWING |

---

### Behavioral Spot-Checks

Fase 09 produz Server Actions e um Server Component — não há endpoint testável de forma isolada sem dev server ativo. Spot-checks de runtime saltados.

| Comportamento | Comando | Resultado | Status |
|---------------|---------|-----------|--------|
| Arquivo seed route existe e tem guard NODE_ENV | `grep "NODE_ENV" web/app/api/seed/route.ts` | Linha 10 encontrada | PASS |
| Server Actions exportadas corretamente | `grep "^export async function" web/app/(dashboard)/actions.ts` | 3 funções (updateCaption, approvePublication, requestRegeneration) | PASS |
| Dashboard Page importa ContentQueue e faz db.select | `grep "ContentQueue\|db.select" web/app/(dashboard)/dashboard/page.tsx` | Ambos encontrados | PASS |
| useOptimistic com updater correto | `grep -A2 "useOptimistic" web/components/publication-card.tsx` | Apenas 1 argumento — sem updater function | FAIL |

---

### Requirements Coverage

| Requirement | Plano | Descrição | Status | Evidência |
|-------------|-------|-----------|--------|-----------|
| CONT-01 | 09-02 | Fila de conteúdo com preview | SATISFIED | Dashboard exibe ContentQueue com PublicationCard renderizando mediaUrl e caption de cada publicação |
| CONT-02 | 09-01, 09-02 | Edição de legenda inline | SATISFIED | updateCaption SA com Zod max 2200 + PublicationCard modo 'edit' com Textarea inline |
| CONT-03 | 09-01, 09-02 | Regeneração de conteúdo com limite por plano | PARTIAL | requestRegeneration SA com verificação de limite funcional mas sem transação atômica (race condition CR-01). Interface corretamente reflete o estado skeleton (quando useOptimistic for corrigido). |
| CONT-04 | 09-01, 09-02 | Aprovação de conteúdo | SATISFIED | approvePublication SA muda status para 'approved' + PublicationCard com optimistic update imediato |

---

### Anti-Patterns Found

| Arquivo | Linha | Padrão | Severidade | Impacto |
|---------|-------|--------|------------|---------|
| `web/components/publication-card.tsx` | 83-85 | `useOptimistic` sem updater function | Blocker | Em React 19 strict mode pode lançar. Em React 18 funciona como passthrough via undocumented behavior — não confiável para produção |
| `web/app/(dashboard)/actions.ts` | 161-195 | Quota check + increment sem transação atômica | Blocker | Race condition: limite de regenerações pode ser ultrapassado por double-click ou múltiplas abas |
| `web/app/(dashboard)/actions.ts` e `web/app/(dashboard)/dashboard/page.tsx` | 14-19 e 10-15 | PLAN_LIMITS duplicado em dois arquivos | Warning | Limite pode divergir entre backend (enforcement) e frontend (display) se um arquivo for atualizado |
| `web/components/ui/tabs.tsx` | 57 | TabsContent unmonta ao trocar aba (`return null`) | Warning | Estado de edição em progresso (mode='edit') é perdido silenciosamente ao trocar de aba |
| `web/components/ui/alert-dialog.tsx` | 51-69 | Sem handler de Escape key, sem focus trap | Warning | Não conforme ARIA APG para modal dialogs — inacessível por teclado |
| `web/app/api/seed/route.ts` | 38-49,130 | Duplicate guard não atômico com INSERT | Warning | Concurrent requests podem gerar conflito de primary key (500) em vez de resposta limpa |
| `web/components/publication-card.tsx` | 177-181 | `<img>` em vez de `next/image` | Info | Sem lazy loading ou otimização de formato |
| `web/app/(dashboard)/actions.ts` | 197-202 | Comentário placeholder Trigger.dev extenso | Info | Poluição de código — melhor como task/issue |

---

### Human Verification Required

#### 1. AlertDialog abre corretamente via clique no botão Regenerar

**Test:** Acessar `/dashboard` com publicações de seed, clicar no botão "Regenerar" de um card com status draft ou pending.
**Expected:** O AlertDialog de confirmação abre mostrando o título "Regenerar conteúdo?" e os botões "Cancelar" e "Regenerar".
**Why human:** O `AlertDialogTrigger` renderiza um `<span onClick={() => setRegenDialogOpen(true)}>` com um `<Button>` filho. O review CR-02 alega que o click não propaga para o span — mas event bubbling deveria carregar o onClick para o span. Necessário teste real para confirmar se o dialog abre ou não.

#### 2. Optimistic update para aprovação reverte corretamente em caso de erro

**Test:** Provocar um erro na Server Action `approvePublication` (ex: publicação com ID inválido via DevTools) e verificar se o badge de status reverte ao valor original.
**Expected:** O badge volta ao status anterior (draft/pending) quando a action retorna `{ success: false }`.
**Why human:** O WR-05 do review aponta que `updateOptimistic` no branch de falha é dead code — o React faz o rollback automaticamente. Necessário confirmar que o rollback automático funciona corretamente no contexto real sem a chamada explícita.

#### 3. Estado skeleton durante regeneração

**Test:** Com o bug CR-03 ainda presente, clicar "Regenerar" e confirmar no AlertDialog.
**Expected:** O card entra em modo skeleton (imagem e texto substituídos por Skeleton pulsante) durante o processamento.
**Why human:** `useOptimistic` sem updater function pode ou não funcionar dependendo da versão React e modo. Necessário confirmar se o skeleton aparece antes da correção do CR-03 ser aplicada.

---

### Gaps Summary

Dois gaps bloqueiam a completude da fase, um crítico e um de segurança:

**Gap 1 — useOptimistic sem updater (CR-03, BLOCKER):** O `useOptimistic` em `publication-card.tsx` linha 83 é chamado com apenas 1 argumento. A assinatura correta do React 18/19 exige `(initialState, updater)`. Sem o updater, o React 18 pode funcionar como passthrough por comportamento não documentado, mas isso é frágil e incorreto. Correção de 1 linha: adicionar `(_state, nextState) => nextState` como segundo argumento.

**Gap 2 — Race condition no contador de regenerações (CR-01, BLOCKER de segurança):** A Server Action `requestRegeneration` verifica o limite e incrementa o contador em 3 statements separados sem transação ou row lock. Um usuário com double-click ou múltiplas abas pode ultrapassar o limite do plano. Correção: envolver em `db.transaction()` com `.for('update')` no SELECT de socialAccount.

Ambos os gaps têm correções diretas e bem documentadas no REVIEW.md da fase. A arquitetura geral da fase está sólida — os 2 gaps são de implementação pontual, não de design.

---

_Verified: 2026-04-20T12:00:00Z_
_Verifier: Claude (gsd-verifier)_
