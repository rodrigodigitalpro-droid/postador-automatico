---
phase: "03"
plan: "03"
subsystem: video-task
tags: [trigger-dev, video, ffmpeg, edge-tts, pixabay, slideshow, reels]
dependency_graph:
  requires: [phase-03-plan-01-media-infra, phase-03-plan-02-image-carousel-tasks]
  provides: [video-task, tts-generator, music-fetcher, video-builder]
  affects: [trigger/pipeline-run.ts]
tech_stack:
  added: []
  patterns:
    - "Edge TTS por slide com durationMs para sincronizar slides e legendas (D-10)"
    - "Pixabay Music API com fallback gracioso — null se sem key ou falha de rede"
    - "FFmpeg concat demuxer com duracao por frame para slideshow sincronizado"
    - "drawtext por janela de tempo (enable='between(t,start,end)') para legendas"
    - "try/finally para cleanup de arquivos temporarios mesmo em erro (Pitfall 6)"
    - "AbortTaskRunError para validacoes nao retriaveis (payload invalido, duracao fora do range)"
key_files:
  created:
    - src/media/tts-generator.ts
    - src/media/music-fetcher.ts
    - src/media/video-builder.ts
    - trigger/video-task.ts
    - src/media/__tests__/tts-generator.test.ts
    - src/media/__tests__/music-fetcher.test.ts
    - src/media/__tests__/video-task.test.ts
  modified: []
decisions:
  - "buildSubtitleFilters exportada publicamente — facilita testes unitarios da funcao de escape"
  - "musicPath declarado como string | null (nao undefined) para type safety no finally cleanup"
  - "jobId gerado com randomUUID() sem hifens — nomes de arquivo temp nao contem input do usuario (threat model)"
metrics:
  duration: "~25 minutos"
  completed_date: "2026-04-14"
  tasks_completed: 7
  files_changed: 7
---

# Phase 3 Plan 3: video-task — Slideshow com Narracao, Musica e Legendas

**One-liner:** video-task Trigger.dev com Edge TTS por slide, musica Pixabay opcional, slideshow FFmpeg 9:16 com drawtext sincronizado e upload R2 do MP4 validado (5-90s, <100MB).

## What Was Built

### 1. `src/media/tts-generator.ts`

Wrapper Edge TTS que gera um `NarrationSegment` por texto de entrada. Cada segmento contém `{ text, audioBuffer: Buffer, durationMs: number }`. VOICE_MAP mapeia idioma para voz Neural: `pt-BR → FranciscaNeural`, `en-US → AriaNeural`, `es-ES → ElviraNeural`. Fallback para `pt-BR` se idioma nao mapeado. `totalDurationMs()` soma todos os `durationMs` para validacao de range.

### 2. `src/media/music-fetcher.ts`

Busca musica royalty-free no Pixabay Music API por nicho. Mapeia nichos conhecidos (saude, negocios, etc.) para queries curadas. Seleciona faixa aleatoria entre os resultados. Retorna `Buffer | null` — retorna `null` graciosamente se `PIXABAY_API_KEY` ausente, se a API retornar erro, ou se o download da faixa falhar. Musica de fundo e completamente opcional.

### 3. `src/media/video-builder.ts`

Montagem FFmpeg em 6 fases:
1. Escrita de slides PNG e audios MP3 em `os.tmpdir()` com nomes baseados em `jobId`
2. Criacao de concat list para video: cada slide dura `narrationMs/1000` segundos (D-10), ultimo frame repetido para evitar truncacao
3. Concatenacao de segmentos de narracao em MP3 unico via `concat demuxer`
4. Mix de narracao (0.8x) + musica (0.25x) via `amix` filter — ou conversao simples para AAC se sem musica (D-13)
5. Montagem final: scale+pad para 1080x1920, `drawtext` por janela de tempo para legendas (D-14), `libx264`, `b:v 4000k`, `movflags +faststart`
6. Validacao de tamanho: `Buffer.length > 100MB` lanca erro

`buildSubtitleFilters()` exportada — escapa texto para drawtext (aspas, dois pontos, virgulas, barras) e trunca em 60 chars para caber na tela. Bloco `finally` garante cleanup de todos os arquivos temp mesmo em caso de erro.

### 4. `trigger/video-task.ts`

Task Trigger.dev com id `"video-task"`. Recebe `{ slides, clientConfig, preRenderedSlides? }`. Fluxo:
1. Valida `slides` (nao-vazio) e `clientConfig` via `ClientConfigSchema`
2. Gera narracao por slide via Edge TTS
3. Valida duracao total: `AbortTaskRunError` se < 5s ou > 90s
4. Reutiliza `preRenderedSlides` base64 do carousel-task OU gera slides 1080x1920 frescos (D-09)
5. Busca musica de fundo Pixabay (fallback gracioso)
6. Monta video via `buildVideo()`
7. Faz upload para R2 e retorna `{ url, durationMs }`

Retry: 2 tentativas (video e caro), backoff exponencial 5s-30s.

### 5. Testes unitarios — 10 testes, 100% verde

- **`tts-generator.test.ts`** (3 testes): um segmento por texto, calculo de duracao total, voz pt-BR aceita
- **`music-fetcher.test.ts`** (2 testes): null sem API key, null em erro HTTP 401
- **`video-task.test.ts`** (5 testes): narracao por slides, validacao de range, geracao de slides 9:16, busca de musica por nicho, decodificacao base64 reversivel

## Verification Results

| Criterio | Status |
|----------|--------|
| `trigger/video-task.ts` existe e exporta `videoTask` com id `"video-task"` | PASS |
| `video-task` recebe `{ slides, clientConfig }` e retorna `{ url, durationMs }` | PASS |
| `video-task` aceita `preRenderedSlides` (base64 strings) para reusar slides do carousel-task | PASS |
| `video-task` valida duracao entre 5s e 90s ANTES de gerar video | PASS |
| `video-task` valida tamanho < 100MB APOS gerar video | PASS |
| `video-task` usa `AbortTaskRunError` para payload invalido e duracao fora do range | PASS |
| `video-builder.ts` limpa arquivos temporarios em `finally` mesmo em caso de erro | PASS |
| `music-fetcher.ts` retorna `null` graciosamente se `PIXABAY_API_KEY` nao configurada | PASS |
| `tts-generator.ts` gera um segmento de audio por slide com `durationMs` > 0 | PASS |
| `npx vitest run src/media/__tests__/` — 10 testes passando | PASS |
| `npx tsc --noEmit` sem erros de tipo | PASS |

## Deviations from Plan

Nenhuma — plano executado exatamente como especificado.

## Known Stubs

Nenhum. Todos os modulos criados tem implementacao funcional completa. Os mocks sao apenas nos testes (nao na implementacao).

## Threat Flags

Nenhuma nova superficie de seguranca introduzida alem das ja documentadas no threat model do plano.

Mitigacoes aplicadas conforme threat model:
- Cleanup em `finally` com `Promise.allSettled` — todos os paths de arquivo temp registrados antes do `try`
- Texto escapado em `buildSubtitleFilters`: aspas simples, dois pontos, virgulas, barras invertidas — nunca template string direto no filtro FFmpeg
- `PIXABAY_API_KEY` nunca logada — apenas status HTTP e tamanho de bytes em `console.log`
- Nomes de arquivo temp usam `randomUUID()` — nunca input do usuario
- Validacao de duracao ANTES de gerar (max 90s); bitrate fixo 4000k; Buffer.length verificado apos geracao

## Self-Check: PASSED
