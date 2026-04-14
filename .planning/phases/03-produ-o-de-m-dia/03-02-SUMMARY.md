---
phase: "03"
plan: "02"
subsystem: media-tasks
tags: [trigger-dev, image-task, carousel-task, pillow, r2, vitest]
dependency_graph:
  requires: [phase-03-plan-01-media-infra]
  provides: [image-task, carousel-task]
  affects: [trigger/video-task.ts, trigger/pipeline-run.ts]
tech_stack:
  added: []
  patterns:
    - "AbortTaskRunError para payload inválido (não retriável)"
    - "Geração sequencial de slides (evita pico de memória)"
    - "Buffers serializados como base64 strings no retorno JSON (para video-task)"
    - "ContentType image/png hardcoded — nunca derivado de input (XSS prevention)"
key_files:
  created:
    - trigger/image-task.ts
    - trigger/carousel-task.ts
    - src/media/__tests__/image-task.test.ts
    - src/media/__tests__/carousel-task.test.ts
    - src/media/__tests__/r2-keys.test.ts
  modified: []
decisions:
  - "slideBuffers retornado como base64 string[] (não Buffer[]) — JSON serialization constraint do Trigger.dev"
  - "Slides gerados sequencialmente (não em paralelo) — prevenção de memory exhaustion (threat model)"
  - "Máximo 10 slides validado na entrada via AbortTaskRunError — memória ~1-3MB/slide"
metrics:
  duration: "~2 minutos"
  completed_date: "2026-04-14"
  tasks_completed: 5
  files_changed: 5
---

# Phase 3 Plan 2: image-task e carousel-task — Geração de Imagens e Carrosseis

**One-liner:** Trigger.dev tasks image-task e carousel-task implementadas com validação Zod, upload R2, serialização base64 para video-task e 18 testes unitários verdes.

## What Was Built

### 1. `trigger/image-task.ts`

Task Trigger.dev com id `"image-task"`. Recebe `{ script, clientConfig }`, valida clientConfig via `ClientConfigSchema.safeParse`, invoca `generateImage()` com dimensões 1080×1080 e o `instagramHandle` do ClientConfig, faz upload do PNG para R2 via `uploadToR2()` com chave gerada por `makeR2Key()`, e retorna `{ url: string }`.

Configuração de retry: 3 tentativas, fator 2, janela 1s–10s com jitter. Erros de payload usam `AbortTaskRunError` (não retriável).

### 2. `trigger/carousel-task.ts`

Task Trigger.dev com id `"carousel-task"`. Recebe `{ slides, clientConfig, returnBuffers? }`. Validações de entrada: mínimo 2 slides, máximo 10 (limite de memória do threat model), clientConfig via Zod. Gera cada slide sequencialmente (não em paralelo) passando `slideNumber` e `totalSlides` para o Python script. Retorna `{ urls: string[], slideBuffers?: string[] }`. Quando `returnBuffers=true`, converte `Buffer[]` para `string[]` base64 — necessário porque JSON não serializa Buffer (video-task reconverte com `Buffer.from(base64, "base64")`).

### 3. Testes unitários — 18 testes, 100% verde

- **`r2-keys.test.ts`** (6 testes): formato da key, unicidade, extensão mp4, clientId no prefixo, uuid sem hífens, data UTC atual
- **`image-task.test.ts`** (6 testes): generateImage com params 1080×1080, makeR2Key, uploadToR2 com Buffer correto, URL pública retornada, Buffer no retorno, ContentType hardcoded
- **`carousel-task.test.ts`** (6 testes): loop N slides com N chamadas, slideNumber/totalSlides passados, urls.length === slides.length, serialização base64 reversível, ContentType hardcoded, dimensões 1080×1080

## Verification Results

| Critério | Status |
|----------|--------|
| `trigger/image-task.ts` existe, exporta `imageTask` com id `"image-task"` | PASS |
| `trigger/carousel-task.ts` existe, exporta `carouselTask` com id `"carousel-task"` | PASS |
| image-task recebe `{ script, clientConfig }` e retorna `{ url: string }` | PASS |
| carousel-task recebe `{ slides, clientConfig }` e retorna `{ urls: string[] }` | PASS |
| carousel-task com `returnBuffers: true` retorna `{ urls, slideBuffers }` (base64) | PASS |
| Ambas as tasks usam `AbortTaskRunError` para payload inválido | PASS |
| `npx vitest run src/media/__tests__/` — 18 testes passando | PASS |
| `npx tsc --noEmit` sem erros de tipo | PASS |

## Deviations from Plan

Nenhuma — plano executado exatamente como especificado.

## Known Stubs

Nenhum. Ambas as tasks têm implementação funcional completa. Os mocks são apenas nos testes (não na implementação das tasks).

## Threat Flags

Nenhuma nova superfície de segurança introduzida além das já documentadas no threat model do plano.

## Self-Check: PASSED
