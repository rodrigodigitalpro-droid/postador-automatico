---
phase: "04"
plan: "01"
subsystem: publish
tags: [meta-api, instagram, trigger.dev, retry, logging, security]
dependency_graph:
  requires: [image-task, carousel-task, video-task, r2-client, client-config-schema]
  provides: [publish-task, MetaApiClient, error-classifier, publish-schemas]
  affects: [trigger.config.ts]
tech_stack:
  added: []
  patterns:
    - "fetch nativo (Node 20 LTS) para chamadas Meta Graph API v21.0"
    - "retry.onThrow do Trigger.dev SDK para poll de Reel com intervalo fixo 30s"
    - "vi.hoisted para mocks que são usados dentro de vi.mock factories"
    - "AbortTaskRunError para erros fatais (10 códigos), Error para transitórios"
    - "metadata.get antes de publicar — proteção contra posts duplicados em retry"
key_files:
  created:
    - src/publish/publish-schemas.ts
    - src/publish/error-classifier.ts
    - src/publish/meta-client.ts
    - src/publish/error-classifier.test.ts
    - src/publish/meta-client.test.ts
    - trigger/publish-task.ts
    - src/publish/__tests__/publish-task.test.ts
  modified: []
decisions:
  - "fetch nativo em vez de axios/got — Node 20 LTS já inclui fetch global, sem dependência adicional"
  - "retry.onThrow para poll de Reel com factor:1 (intervalo fixo 30s) — sem backoff, polling constante como a Meta API recomenda"
  - "metadata.set('instagramMediaId') imediatamente após publish — antes de qualquer outro metadata ou log, para garantir proteção contra duplicação mesmo em crashes no meio da execução"
  - "vi.hoisted() para declarar mocks antes do hoisting de vi.mock — necessário quando mocks são referenciados dentro de factories de vi.mock"
metrics:
  duration_minutes: 67
  completed_date: "2026-04-14"
  tasks_completed: 2
  files_created: 7
  files_modified: 0
  tests_added: 53
  tests_total: 114
---

# Phase 04 Plan 01: publish-task — Meta Graph API image/carousel/reel + retry + logging — Summary

## One-liner

publish-task Trigger.dev unificada para Instagram via Meta Graph API v21.0 com classificação de 10 erros fatais, poll de Reel com retry.onThrow (30s fixo), proteção contra post duplicado via metadata, e token de acesso nunca exposto em logs.

## What Was Built

### Task 1: MetaApiClient + error classifier + schemas (commit 61dcb1c)

**`src/publish/publish-schemas.ts`** — Zod discriminatedUnion para 3 formatos:
- `image`: mediaUrl (URL), caption (max 2200), hashtags (max 30)
- `carousel`: mediaUrls (array URL, min 2 max 10), caption, hashtags
- `reel`: mediaUrl, caption, hashtags
- `PublishResult` interface: instagramMediaId, format, publishedAt (ISO 8601)

**`src/publish/error-classifier.ts`** — Classificação de erros Meta API:
- 10 códigos fatais: 190 (token), 4 (spam), 9 (limite diário), 2207004-2207050
- Status fatais de container: ERROR, EXPIRED
- `throwClassifiedError(code, msg, context)` → AbortTaskRunError (fatal) ou Error (transitório)

**`src/publish/meta-client.ts`** — MetaApiClient com 3 fluxos:
- `publishImage`: POST /media → POST /media_publish (2 passos)
- `publishCarousel`: N × POST /media (filhos) → POST /media (pai CAROUSEL) → POST /media_publish (3+ passos)
- `publishReel`: POST /media → poll GET /{container}?fields=status_code → POST /media_publish (3 passos + poll)
- Token passado via URLSearchParams apenas, nunca em URL ou logs

### Task 2: publish-task + testes de integração (commit 6cd8ffe)

**`trigger/publish-task.ts`** — Task Trigger.dev id "publish-task":
- retry: maxAttempts 5, factor 2, minTimeout 2s, maxTimeout 30s, randomize true
- maxDuration: 600s (necessário para poll de Reel até 5 min)
- Fluxo: valida payload (Zod) → valida clientConfig → lê token de env → checa duplicação → monta caption → publica → grava metadata
- Caption: `caption + "\n\n" + hashtags.map(h => h.startsWith("#") ? h : "#" + h).join(" ")`
- Proteção duplicação (T-4-02): checa `metadata.get("instagramMediaId")` antes de publicar
- Logging: `logger.info` com clientId, format, attempt, igUserId — sem token
- Metadata: status (tentativa/publicado/falhou), format, clientId, attempt, instagramMediaId, publishedAt, errorMessage

## Tests

53 novos testes adicionados:
- 23 testes error-classifier: todos os 10 códigos fatais, 5 status de container, throwClassifiedError
- 10 testes meta-client: publishImage, publishCarousel, publishReel com mocks de fetch
- 20 testes publish-task: PUB-01 a PUB-05 + T-4-01 (token em logs) + T-4-02 (duplicação) + validações

Suite completa: 114/114 passando, zero regressões.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Correção de contexto `ctx` nos testes da publish-task**
- **Found during:** Task 2 — primeiros testes
- **Issue:** A task recebe `(payload, { ctx })` mas os testes passavam `baseCtx` diretamente em vez de `{ ctx: baseCtx }`, causando `TypeError: Cannot read properties of undefined (reading 'attempt')`
- **Fix:** Renomeado para `baseRunCtx = { ctx: { attempt: { number: 1 } } }` passado corretamente
- **Files modified:** src/publish/__tests__/publish-task.test.ts
- **Commit:** 6cd8ffe

**2. [Rule 1 - Bug] Mock de AbortTaskRunError no retry.onThrow**
- **Found during:** Task 2 — testes de erro fatal
- **Issue:** O mock de `retry.onThrow` referenciava `AbortTaskRunError` via closure do módulo mockado, causando falha na verificação `instanceof`
- **Fix:** Extraído `ActualAbort` do `vi.importActual` antes de retornar o mock, para usar a classe real no `instanceof`
- **Files modified:** src/publish/__tests__/publish-task.test.ts
- **Commit:** 6cd8ffe

**3. [Rule 1 - Bug] vi.mock com variáveis externas (hoisting)**
- **Found during:** Task 2 — primeiro run dos testes
- **Issue:** `vi.mock` é hoisted para o topo do arquivo pelo Vitest, fazendo com que referências a variáveis (`mockLogger`, `mockMetadata`) causem `ReferenceError: Cannot access before initialization`
- **Fix:** Uso de `vi.hoisted()` para declarar os mocks antes do hoisting, seguindo o padrão correto do Vitest
- **Files modified:** src/publish/__tests__/publish-task.test.ts
- **Commit:** 6cd8ffe

## Known Stubs

Nenhum stub identificado. Todos os módulos têm implementação completa.

## Threat Flags

Nenhuma nova superfície de ameaça identificada além do que está documentado no threat_model do plano. Todas as mitigações foram implementadas:

| Threat | Mitigação implementada |
|--------|----------------------|
| T-4-01 Token em logs | Token nunca passado a logger ou metadata — verificado por 2 testes unitários |
| T-4-02 Post duplicado | metadata.get check antes do publish + metadata.set imediato após publish |
| T-4-03 Erros fatais retentados | AbortTaskRunError para todos os 10 códigos fatais + status ERROR/EXPIRED |
| T-4-04 Input injection | Zod valida caption (max 2200) e hashtags (max 30) antes de chamar API |
| T-4-05 Rate limit poll Reel | minTimeoutInMs: 30000, maxAttempts: 10 — máximo 10 chamadas em ~5 min |

## Self-Check: PASSED

- Todos os 7 arquivos criados: FOUND
- Commits 61dcb1c e 6cd8ffe: FOUND
- Suite completa: 114/114 testes passando
