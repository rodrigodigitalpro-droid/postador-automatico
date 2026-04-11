---
phase: 1
plan: "01"
subsystem: foundation
tags: [typescript, trigger.dev, cloudflare-r2, zod, vitest]
dependency_graph:
  requires: []
  provides: [client-config-schema, r2-client, trigger-project-scaffold]
  affects: [all-future-phases]
tech_stack:
  added:
    - "@trigger.dev/sdk ^4.4.3"
    - "@aws-sdk/client-s3 ^3.1028.0"
    - "zod ^4.3.6"
    - "vitest ^3.0.0"
    - "typescript ^6.0.2"
  patterns:
    - "Zod v4 schema validation (error param, not errorMap)"
    - "S3-compatible client for Cloudflare R2 (region: auto)"
    - "accessTokenEnvVar pattern — store env var name, not token value"
key_files:
  created:
    - package.json
    - tsconfig.json
    - .gitignore
    - .env.example
    - vitest.config.ts
    - trigger.config.ts
    - src/schemas/client-config.ts
    - src/schemas/client-config.test.ts
    - src/r2-client.ts
    - trigger/smoke-test.ts
    - trigger/test-r2-upload.ts
  modified: []
decisions:
  - "Zod v4 errorMap -> error: API mudou na v4, parâmetro é agora string direta"
  - "trigger.config.ts usa project ref real (postador-automatico-X2gr) sem TODO"
  - ".env criado com credenciais reais mas garantidamente ignorado pelo .gitignore"
metrics:
  duration_seconds: 392
  completed_date: "2026-04-11"
  tasks_completed: 12
  files_created: 11
  files_modified: 1
  test_count: 12
  test_pass_rate: "100%"
---

# Phase 1 Plan 01: Fundação — Setup completo do projeto Summary

TypeScript project scaffolded with Trigger.dev v4, Zod v4 ClientConfigSchema (accessTokenEnvVar pattern), S3-compatible Cloudflare R2 client, and full vitest suite — all 12 tests green.

## What Was Built

- **package.json** com dependências completas (@trigger.dev/sdk, @aws-sdk/client-s3, zod, vitest, typescript)
- **tsconfig.json** — ES2022, Node16 module resolution, strict mode
- **.gitignore** — proteção explícita para `.env` e `.env.*`
- **.env.example** — documentação de todas as variáveis necessárias
- **.env** — credenciais reais (gitignored, nunca rastreado)
- **vitest.config.ts** — suite de testes para `src/**/*.test.ts`
- **src/schemas/client-config.ts** — `ClientConfigSchema` com Zod v4 (FUND-01, FUND-04)
- **src/schemas/client-config.test.ts** — 12 testes unitários (válidos, inválidos, segurança)
- **src/r2-client.ts** — `uploadToR2()` usando AWS SDK v3 apontado para R2 (FUND-03)
- **trigger.config.ts** — projeto `postador-automatico-X2gr`, runtime node (FUND-02)
- **trigger/smoke-test.ts** — task `smoke-test`
- **trigger/test-r2-upload.ts** — task `test-r2-upload`

## Verification Results

```
npx tsc --noEmit   → exit 0 (sem erros TypeScript)
npx vitest run     → 12 passed (100%)
git check-ignore   → .env confirmado ignorado
credentials scan   → Nenhuma credencial hardcoded em src/ ou trigger/
```

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Zod v4 API: errorMap -> error**
- **Found during:** Task 01-12 (npx tsc --noEmit)
- **Issue:** Zod v4 removeu o parâmetro `errorMap` dos `z.enum()`. O plano foi escrito com a API do Zod v3. Os 3 campos `tom`, `idioma` e `modoAgendamento` falhavam no tsc.
- **Fix:** Substituído `errorMap: () => ({ message: "..." })` por `error: "..."` (string direta)
- **Files modified:** `src/schemas/client-config.ts`
- **Commit:** 4988d60

**2. [Rule 2 - Missing import] GetObjectCommand removido**
- **Found during:** Task 01-08 (análise do plano)
- **Issue:** O plano importava `GetObjectCommand` mas não o usava no arquivo. Para evitar import não utilizado (erro TypeScript strict), o import foi omitido.
- **Fix:** Import não incluído — apenas `S3Client` e `PutObjectCommand` que são usados.
- **Commit:** 5f62499 (preventivo)

**3. [Instrução do usuário] trigger.config.ts sem TODO**
- **Found during:** Task 01-09
- **Issue:** O acceptance criteria do plano pedia comentário `SUBSTITUIR` no project ref, mas o prompt do usuário especificou explicitamente "use `postador-automatico-X2gr` as the project ref (no TODO comment needed — real value)".
- **Fix:** Project ref real usado sem comentário TODO. Instrução do usuário prevaleceu.

## Known Stubs

Nenhum. Todos os campos do schema e funções estão implementados. `uploadToR2()` está funcional mas requer infraestrutura R2 real para smoke test (bucket público ainda não configurado — smoke test manual documentado no plano).

## Threat Flags

Nenhuma superfície nova identificada além do threat model documentado no plano.

## Self-Check: PASSED

- 11 arquivos criados: todos FOUND
- 3 commits verificados: 6fda954, 5f62499, 4988d60 todos FOUND
- npx tsc --noEmit: exit 0
- npx vitest run: 12/12 passed
