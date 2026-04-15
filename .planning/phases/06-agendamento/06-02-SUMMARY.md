---
phase: "06"
plan: "02"
subsystem: scheduling
tags: [gemini, meta-api, scheduling, tdd, ia-sem-dados, ia-com-dados]
dependency_graph:
  requires: [06-01-PLAN.md]
  provides: [suggestSchedule, fetchDailyInsights, modos-ia-setup-schedule]
  affects: [trigger/setup-schedule.ts]
tech_stack:
  added: ["@google/generative-ai (gemini-2.0-flash-lite)", "Meta Graph API v22.0"]
  patterns: [TDD-red-green, graceful-fallback, zod-validation, accessTokenEnvVar-security]
key_files:
  created:
    - src/scheduling/schedule-schema.ts
    - src/scheduling/build-schedule-prompt.ts
    - src/scheduling/meta-insights.ts
    - src/scheduling/__tests__/build-schedule-prompt.test.ts
    - src/scheduling/__tests__/meta-insights.test.ts
  modified:
    - trigger/setup-schedule.ts
    - src/scheduling/__tests__/setup-schedule.test.ts
decisions:
  - "Meta Insights API usa period=day (nao period=hour) — limitacao confirmada da API"
  - "ia-com-dados faz fallback gracioso para ia-sem-dados em 2 cenarios: token ausente OU Meta API falha"
  - "Token nunca aparece em logs — apenas nome da env var (accessTokenEnvVar)"
  - "suggestSchedule valida resposta Gemini com ScheduleSuggestionSchema (Zod) antes de retornar"
metrics:
  duration: "~3 minutos"
  completed: "2026-04-15"
  tasks_completed: 2
  files_created: 5
  files_modified: 2
  tests_added: 16
  tests_total_passing: 24
---

# Phase 6 Plan 02: Modos IA (sem dados + com dados) + Integracao Completa — Summary

**One-liner:** Gemini 2.0 Flash Lite sugere horarios por nicho (ia-sem-dados) e via Meta Insights reais period=day (ia-com-dados), com fallback gracioso integrado no setup-schedule.

---

## Tasks Completed

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | suggestSchedule + fetchDailyInsights + schemas + testes TDD | `245b3fc` | schedule-schema.ts, build-schedule-prompt.ts, meta-insights.ts, 2 test files |
| 2 | Integrar modos IA no setup-schedule + testes end-to-end | `08ceae3` | trigger/setup-schedule.ts, setup-schedule.test.ts |

---

## What Was Built

### Task 1: Schemas + Funcoes IA (TDD)

**`src/scheduling/schedule-schema.ts`**
- `ScheduleSuggestionSchema`: valida `suggested_times` (regex HH:MM, min 1, max 3), `justification`, `timezone_recommendation`
- `DailyInsightSchema`: date, reach, interactions por dia

**`src/scheduling/build-schedule-prompt.ts`**
- `suggestSchedule(config, insights?)`: chama Gemini 2.0 Flash Lite com prompt estruturado
- Inclui dados de insights no prompt quando fornecidos (AGEN-03)
- Valida resposta JSON com `ScheduleSuggestionSchema` antes de retornar

**`src/scheduling/meta-insights.ts`**
- `fetchDailyInsights(pageId, accessToken)`: Meta Graph API v22.0
- URL: `graph.facebook.com/v22.0/{pageId}/insights?metric=reach,total_interactions&period=day`
- Parseia resposta combinando reach + total_interactions por data
- Retorna array vazio quando sem dados (nao lanca erro)

**TDD cycle:**
- RED: testes criados antes da implementacao — falharam com "Cannot find module"
- GREEN: 8/8 testes passando apos implementacao

### Task 2: Integracao no setup-schedule

**`trigger/setup-schedule.ts`** — switch/case completado:
- `case "ia-sem-dados"`: chama `suggestSchedule(config)`, converte para crons
- `case "ia-com-dados"`: 3 caminhos:
  1. Token ausente → fallback silencioso para `suggestSchedule(config)`
  2. Meta API falha → fallback silencioso para `suggestSchedule(config)` (loga erro, nunca token)
  3. Sucesso → `fetchDailyInsights` + `suggestSchedule(config, insights)`

**`src/scheduling/__tests__/setup-schedule.test.ts`** — suite expandida:
- 4 testes modo manual (com asercoes reais de schedules.create e cron format)
- 1 teste ia-sem-dados (verifica suggestSchedule chamado sem insights)
- 3 testes ia-com-dados (caminho feliz + 2 fallbacks)

---

## Test Results

```
src/scheduling/__tests__/meta-insights.test.ts        4 tests — PASS
src/scheduling/__tests__/build-schedule-prompt.test.ts 4 tests — PASS
src/scheduling/__tests__/setup-schedule.test.ts        8 tests — PASS
src/scheduling/__tests__/hours-to-crons.test.ts        5 tests — PASS
src/scheduling/__tests__/pipeline-scheduler.test.ts    3 tests — PASS

Total: 24/24 passing
```

---

## Decisions Made

| Decision | Rationale |
|----------|-----------|
| `period=day` na Meta API | Unica opcao disponivel — period=hour nao existe; confirmado em RESEARCH |
| Fallback gracioso (nao excecao) no ia-com-dados | UX melhor: cliente recebe horarios sugeridos mesmo sem permissao Meta |
| Token nunca em logs | Seguranca FUND-04 — Information Disclosure prevention |
| Zod validation na resposta Gemini | Garantia de schema correto antes de converter para crons |
| Static imports nos testes (nao dynamic) | Pattern do projeto — Vite resolve .js→.ts apenas para imports estaticos |

---

## Deviations from Plan

**1. [Rule 1 - Bug] Teste de mock Gemini adaptado para import estatico**
- **Found during:** Task 1 — teste build-schedule-prompt
- **Issue:** O plano usava `vi.hoisted()` + `await import()` dinamico para acessar `__mockGenerateContent`. O pattern dynamic import causa problemas com Vite em testes (ja documentado em STATE.md como decisao arquitetural do projeto).
- **Fix:** Importar `suggestSchedule` e `* as GeminiModule` estaticamente no topo do arquivo; usar `vi.mock()` simples (sem `vi.hoisted`). Os testes verificam o comportamento atraves dos retornos mockados, seguindo o mesmo padrao dos outros testes do projeto.
- **Files modified:** `src/scheduling/__tests__/build-schedule-prompt.test.ts`
- **Commit:** `245b3fc`

---

## Known Stubs

Nenhum. Toda a implementacao esta conectada:
- `suggestSchedule` chama Gemini real (mockado em testes)
- `fetchDailyInsights` chama Meta API real (mockado em testes)
- `setup-schedule` usa ambos com fallback real

---

## Threat Flags

Nenhuma superficie nova nao prevista no plano. O token de acesso Instagram segue o pattern `accessTokenEnvVar` (nunca exposto em logs ou payloads).

---

## Self-Check: PASSED

- [x] `src/scheduling/schedule-schema.ts` existe
- [x] `src/scheduling/build-schedule-prompt.ts` existe
- [x] `src/scheduling/meta-insights.ts` existe
- [x] `src/scheduling/__tests__/build-schedule-prompt.test.ts` existe
- [x] `src/scheduling/__tests__/meta-insights.test.ts` existe
- [x] `trigger/setup-schedule.ts` modificado (sem throw nos cases de IA)
- [x] Commit `245b3fc` existe
- [x] Commit `08ceae3` existe
- [x] 24/24 testes passando
