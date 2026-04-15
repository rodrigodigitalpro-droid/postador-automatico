---
phase: "06"
plan: "01"
subsystem: agendamento
tags: [scheduling, cron, trigger-dev, tdd]
dependency_graph:
  requires: [pipeline-run, client-config-schema]
  provides: [hoursToCrons, pipeline-scheduler-task, setup-schedule-task]
  affects: [trigger/pipeline-scheduler.ts, trigger/setup-schedule.ts]
tech_stack:
  added: []
  patterns: [schedules.task, deduplicationKey idempotence, env-var config pattern]
key_files:
  created:
    - src/scheduling/hours-to-crons.ts
    - src/scheduling/__tests__/hours-to-crons.test.ts
    - src/scheduling/__tests__/pipeline-scheduler.test.ts
    - src/scheduling/__tests__/setup-schedule.test.ts
    - trigger/pipeline-scheduler.ts
    - trigger/setup-schedule.ts
  modified:
    - vitest.config.ts
decisions:
  - "Imports estáticos em vez de dynamic import nos testes — Vite só resolve .js→.ts em imports estáticos"
  - "Paths relativos corrigidos para ../../../trigger/ (3 níveis a partir de src/scheduling/__tests__/)"
  - "vi.hoisted() não pode envolver vi.mock() no vitest v3 — mocks movidos para topo do arquivo"
metrics:
  duration_minutes: 25
  completed_date: "2026-04-15"
  tasks_completed: 2
  files_created: 6
  files_modified: 1
requirements: [AGEN-01]
---

# Phase 06 Plan 01: Infraestrutura de Agendamento + Modo Manual — Summary

**One-liner:** Helper `hoursToCrons` (HH:MM→cron) + `pipeline-scheduler` (schedules.task que carrega config do env) + `setup-schedule` (cria crons idempotentes via deduplicationKey para modo manual).

## What Was Built

### Task 1: hoursToCrons helper (TDD — RED→GREEN)

- `src/scheduling/hours-to-crons.ts`: converte `["08:00", "18:30"]` → `["0 8 * * *", "30 18 * * *"]`
- `src/scheduling/__tests__/hours-to-crons.test.ts`: 5 testes cobrindo simples, múltiplos, minutos, meia-noite, array vazio
- Commit: `9890c8b`

### Task 2: pipeline-scheduler + setup-schedule (TDD — RED→GREEN)

- `trigger/pipeline-scheduler.ts`: `schedules.task` com id `"pipeline-scheduler"`. Extrai `clientId` de `payload.externalId`, constrói `CLIENT_CONFIG_<ID>`, faz parse + validação via `ClientConfigSchema`, dispara `pipelineRunTask.triggerAndWait`. Token nunca logado.
- `trigger/setup-schedule.ts`: `task` com id `"setup-schedule"`. Valida `clientConfig`, faz switch em `modoAgendamento`: modo `manual` converte `horariosFixos` em crons via `hoursToCrons` e chama `schedules.create` com `deduplicationKey: "${clientId}-schedule-${i}"`. Modos `ia-sem-dados`/`ia-com-dados` lançam `AbortTaskRunError` — guards para Plan 02.
- Commit: `996a9c9`

## Verification Results

```
Test Files  18 passed (18)
Tests       142 passed (142)
```

- `npx vitest run src/scheduling/__tests__/` — 12 testes passando (5 + 3 + 4)
- Suite completa: 18 arquivos, 142 testes — zero regressões
- `pipelineSchedulerTask.id === "pipeline-scheduler"` — confirmado
- `setupScheduleTask.id === "setup-schedule"` — confirmado
- `deduplicationKey` segue padrão `${clientId}-schedule-${i}` — confirmado no código
- Token Instagram nunca logado — apenas `clientId` e `nicho` nos logs — confirmado

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] vi.hoisted() wrapping vi.mock() incompatível com vitest v3**
- **Found during:** Task 2, RED phase
- **Issue:** O plano usava `vi.hoisted(() => { vi.mock(...) })` — vitest v3 lança `SyntaxError: Cannot call vi.mock() inside vi.hoisted()`
- **Fix:** Mocks movidos para o topo do arquivo diretamente (`vi.mock()` já é hoistado automaticamente); `vi.hoisted()` usado apenas para declarar variáveis de mock compartilhadas
- **Files modified:** `src/scheduling/__tests__/pipeline-scheduler.test.ts`, `src/scheduling/__tests__/setup-schedule.test.ts`

**2. [Rule 1 - Bug] Paths relativos incorretos no plano (../../trigger/ vs ../../../trigger/)**
- **Found during:** Task 2, RED phase
- **Issue:** O plano especificava `../../trigger/` a partir de `src/scheduling/__tests__/`, mas esse caminho resolve para `src/trigger/` (que não existe). O caminho correto é `../../../trigger/` (3 níveis: `__tests__` → `scheduling` → `src` → raiz)
- **Fix:** Todos os imports de trigger nos arquivos de teste corrigidos para `../../../trigger/`
- **Files modified:** ambos os arquivos de teste

**3. [Rule 1 - Bug] Dynamic imports no corpo do teste não resolvem .js→.ts no Vite**
- **Found during:** Task 2, após correção de paths
- **Issue:** O plano usava `await import("../../trigger/setup-schedule.js")` dentro do corpo dos testes. O Vite/Vitest resolve `.js`→`.ts` apenas para imports estáticos no topo, não para dynamic imports em runtime.
- **Fix:** Convertidos para imports estáticos no topo do arquivo, seguindo o padrão já estabelecido no projeto (`pipeline-run.test.ts`)

**4. [Chore] resolve.extensions adicionado ao vitest.config.ts**
- **Found during:** Task 2, debugging de resolução de módulos
- **Motivo:** Tentativa de fix para o problema de resolução (Rule 3); mantido pois não causa regressões e pode ser útil para futuros testes

## Known Stubs

- `setup-schedule.ts` lança `AbortTaskRunError` para `ia-sem-dados` e `ia-com-dados` — intencional, não é stub de dados, é guard de implementação. Plan 02 substitui por `suggestSchedule()` e `fetchDailyInsights()`.

## Threat Flags

Nenhuma superfície nova de segurança introduzida além do planejado. `pipeline-scheduler.ts` acessa `process.env[configEnvVar]` — comportamento esperado e documentado no padrão do projeto.

## Self-Check: PASSED

- `src/scheduling/hours-to-crons.ts` — EXISTS
- `src/scheduling/__tests__/hours-to-crons.test.ts` — EXISTS
- `src/scheduling/__tests__/pipeline-scheduler.test.ts` — EXISTS
- `src/scheduling/__tests__/setup-schedule.test.ts` — EXISTS
- `trigger/pipeline-scheduler.ts` — EXISTS
- `trigger/setup-schedule.ts` — EXISTS
- Commit `9890c8b` — EXISTS (feat(06-01): implementar hoursToCrons helper com testes TDD)
- Commit `996a9c9` — EXISTS (feat(06-01): implementar pipeline-scheduler e setup-schedule com TDD)
- 142 testes passando — CONFIRMED
