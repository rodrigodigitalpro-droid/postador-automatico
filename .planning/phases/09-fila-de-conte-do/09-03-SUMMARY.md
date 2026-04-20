---
phase: 09-fila-de-conte-do
plan: 03
status: complete
completed: 2026-04-20
gaps_closed: 2
---

# Plan 09-03: Gap Closure — useOptimistic + Race Condition

## Objective

Fechar 2 gaps bloqueadores identificados na verificação da fase 09.

## Tasks Completed

| # | Task | Status |
|---|------|--------|
| 1 | Corrigir useOptimistic — adicionar updater function obrigatória | ✓ Done |
| 2 | Corrigir race condition em requestRegeneration — UPDATE condicional atômico | ✓ Done |

## What Was Built

### Gap 1 — useOptimistic corrigido (publication-card.tsx:83-86)

`useOptimistic` agora chamado com dois argumentos:
```typescript
const [optimistic, updateOptimistic] = useOptimistic<OptimisticState, OptimisticState>(
  { status: publication.status as PublicationStatus, caption: publication.caption },
  (_currentState: OptimisticState, nextState: OptimisticState): OptimisticState => nextState
);
```
Comportamento determinístico garantido no React 18 e React 19 strict mode.

### Gap 2 — requestRegeneration atômica (actions.ts:134-198)

Substituídos SELECT + 2 UPDATEs separados por UPDATE condicional atômico:
- **Passo 1 (reset):** `UPDATE ... WHERE regenerationsResetAt < monthStart` — no-op seguro se mês não mudou; requests concorrentes não duplicam o reset.
- **Passo 2 (incremento):** `UPDATE ... SET counter + 1 WHERE lt(counter, limit) RETURNING counter` — PostgreSQL serializa UPDATEs por linha; `.returning([])` sinaliza limite atingido sem SELECT extra.

Constraint: `drizzle-orm/neon-http` não suporta `db.transaction()` — UPDATE condicional é a única alternativa compatível com o driver existente.

## Key Files Modified

| File | Change |
|------|--------|
| `web/components/publication-card.tsx` | useOptimistic com updater function (linha 83-86) |
| `web/app/(dashboard)/actions.ts` | requestRegeneration atômica + imports sql/isNull/lt/or |

## Verification

- `grep "useOptimistic<OptimisticState, OptimisticState>" web/components/publication-card.tsx` → presente
- `grep "_currentState.*nextState" web/components/publication-card.tsx` → presente
- `grep "lt(socialAccounts" web/app/(dashboard)/actions.ts` → 1 ocorrência
- `grep "\.returning(" web/app/(dashboard)/actions.ts` → 1 ocorrência com regenerationsUsedThisMonth
- `grep "db\.transaction" web/app/(dashboard)/actions.ts` → vazio
- `cd web && npx tsc --noEmit` → zero erros

## Self-Check: PASSED
