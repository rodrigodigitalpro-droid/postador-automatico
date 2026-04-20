---
phase: 09-fila-de-conte-do
plan: "01"
subsystem: database
tags: [drizzle-orm, neon-postgres, nextjs, server-actions, zod, typescript]

# Dependency graph
requires:
  - phase: 08-autentica-o-e-onboarding
    provides: "auth via Better Auth, socialAccounts schema, db singleton, onboarding pattern"
provides:
  - "Colunas regenerationsUsedThisMonth e regenerationsResetAt na tabela social_accounts (Neon)"
  - "Server Action updateCaption com validacao Zod (max 2200 chars) e ownership check"
  - "Server Action approvePublication com validacao de sessao e ownership"
  - "Server Action requestRegeneration com limite mensal e reset automatico"
  - "Tipo PublicationStatus exportado de schema.ts"
  - "Rota GET /api/seed para dados de teste (somente NODE_ENV=development)"
affects:
  - "09-02 — UI da fila de conteudo depende dessas actions e do schema atualizado"
  - "fase-11 — billing real substituira PLAN_LIMITS hardcoded"

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "getOwnedPublication helper previne IDOR em todos os Server Actions"
    - "startOfCurrentMonth() em UTC para reset de contador livre de fuso horario"
    - "Guard NODE_ENV !== 'development' no topo de rotas de seed"
    - "Tipos de retorno union (success: true | success: false) em todas as Server Actions"

key-files:
  created:
    - web/app/(dashboard)/actions.ts
    - web/app/api/seed/route.ts
  modified:
    - web/db/schema.ts

key-decisions:
  - "Trigger.dev tasks.trigger() omitido — TRIGGER_SECRET_KEY nao disponivel; publicacao fica em status pending ate integracao real"
  - "PLAN_LIMITS hardcoded (starter=3, pro=10, agency=Infinity) ate Phase 11 fazer billing real"
  - "startOfCurrentMonth() calculado em UTC para evitar bugs de fuso horario"
  - "seedPublications usa as const em cada status para type safety com o schema Drizzle"

patterns-established:
  - "Server Action padrao: 'use server' + auth.api.getSession + redirect('/login') + ownership check via getOwnedPublication"
  - "Tipos de retorno union explicitamente exportados por Server Action"

requirements-completed:
  - CONT-02
  - CONT-03
  - CONT-04

# Metrics
duration: 6min
completed: 2026-04-20
---

# Phase 09 Plan 01: Fila de Conteudo — Camada de Dados Summary

**Schema Drizzle ampliado com rastreamento de regeneracoes + 3 Server Actions autenticadas com ownership check + rota de seed para dados de teste**

## Performance

- **Duration:** 6 min
- **Started:** 2026-04-20T09:04:17Z
- **Completed:** 2026-04-20T09:10:33Z
- **Tasks:** 3
- **Files modified:** 3 (1 modificado, 2 criados)

## Accomplishments
- Schema `socialAccounts` ampliado com `regenerationsUsedThisMonth` (integer, default 0, notNull) e `regenerationsResetAt` (timestamp, nullable); migration aplicada ao Neon com `drizzle-kit push` (saida: "Changes applied")
- Tipo `PublicationStatus` exportado do schema.ts para uso type-safe no Plano 02
- Tres Server Actions criadas em `web/app/(dashboard)/actions.ts`: `updateCaption` (Zod max 2200 chars), `approvePublication`, `requestRegeneration` (limite mensal com reset automatico em UTC)
- Helper `getOwnedPublication` centraliza verificacao de ownership e previne IDOR em todas as actions
- Rota GET `/api/seed` cria 5 publicacoes de teste cobrindo 4 status (draft, pending, approved, failed), com guard de ambiente e verificacao de duplicatas

## Task Commits

1. **Task 1: Ampliar schema Drizzle + drizzle-kit push** - `c2b4abb` (feat)
2. **Task 2: Server Actions — updateCaption, approvePublication, requestRegeneration** - `9587bdb` (feat)
3. **Task 3: Rota de seed para dados de teste** - `1f579bf` (feat)

## Files Created/Modified
- `web/db/schema.ts` — Adicionadas colunas regenerationsUsedThisMonth, regenerationsResetAt e tipo PublicationStatus
- `web/app/(dashboard)/actions.ts` — Tres Server Actions autenticadas com ownership e controle de limite mensal
- `web/app/api/seed/route.ts` — Rota GET de seed restrita a NODE_ENV=development

## Decisions Made
- Trigger.dev `tasks.trigger()` omitido: TRIGGER_SECRET_KEY nao configurado; publicacao muda para `pending` e contador incrementa — comportamento correto para UI, integracao real adicionada em fase futura
- `PLAN_LIMITS` hardcoded (starter=3, pro=10, agency=Infinity) porque Phase 11 fara billing real
- `startOfCurrentMonth()` calculado com `Date.UTC` para reset correto independente do fuso horario do servidor

## Deviations from Plan

Nenhum — plano executado exatamente como especificado. A omissao do `tasks.trigger()` ja estava documentada no plano como comportamento esperado para esta fase.

## Issues Encountered

Nenhum. `npx tsc --noEmit` passou sem erros apos cada task. `drizzle-kit push` aplicou as colunas sem conflitos.

## User Setup Required

Nenhum — nenhuma variavel de ambiente nova necessaria. `DATABASE_URL` ja configurada na Fase 07.

## Threat Surface Scan

Nenhuma superficie nova fora do threat model do plano. Todas as ameacas T-09-01 a T-09-08 foram mitigadas conforme especificado:
- Autenticacao via `auth.api.getSession` em todas as 4 rotas
- Ownership check via `and(eq(publications.id, ...), eq(publications.userId, ...))` previne IDOR
- Guard `NODE_ENV !== 'development'` bloqueia `/api/seed` em producao

## Known Stubs

- `requestRegeneration`: Trigger.dev integration ausente — publicacao fica em status `pending` indefinidamente ate que a integracao real seja adicionada. Este stub e intencional e documentado no codigo; o Plano de billing (Phase 11) e/ou a configuracao de TRIGGER_SECRET_KEY resolverao.

## Next Phase Readiness

Pronto para o Plano 09-02 (UI da fila de conteudo):
- Schema banco atualizado e sincronizado com Neon
- Server Actions disponiveis para import direto
- Rota `/api/seed` disponivel para popular dados de teste no dev
- Tipo `PublicationStatus` disponivel para filtros da UI

---
*Phase: 09-fila-de-conte-do*
*Completed: 2026-04-20*

## Self-Check: PASSED

- FOUND: web/db/schema.ts
- FOUND: web/app/(dashboard)/actions.ts
- FOUND: web/app/api/seed/route.ts
- FOUND: .planning/phases/09-fila-de-conte-do/09-01-SUMMARY.md
- Commits c2b4abb, 9587bdb, 1f579bf verificados no log
