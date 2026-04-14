---
phase: "03"
plan: "01"
subsystem: media-infrastructure
tags: [pillow, python, ffmpeg, trigger-dev, r2, image-generation]
dependency_graph:
  requires: [phase-01-fundacao, phase-02-geracao]
  provides: [image-generation-infra, r2-key-helper, python-extension-setup]
  affects: [trigger/image-task.ts, trigger/carousel-task.ts, trigger/video-task.ts]
tech_stack:
  added:
    - "@trigger.dev/python@4.4.3 — build extension para Pillow no container Trigger.dev"
    - "@andresaya/edge-tts@1.8.0 — TTS TypeScript nativo sem API key"
    - "fluent-ffmpeg@2.1.3 — API Node.js para FFmpeg"
    - "@types/fluent-ffmpeg — tipos TypeScript"
    - "Pillow>=10.0.0 (Python) — geração de imagens"
  patterns:
    - "Python->Node.js via base64 stdout (pattern documentado em 03-RESEARCH.md)"
    - "Build extensions declaradas em trigger.config.ts"
    - "Font loading com cadeia de fallback: Inter-Bold.ttf -> DejaVuSans -> load_default()"
key_files:
  created:
    - requirements.txt
    - src/python/generate_image.py
    - src/python/fonts/Inter-Bold.ttf
    - src/media/r2-keys.ts
    - src/media/r2-keys.test.ts
    - src/media/image-generator.ts
  modified:
    - package.json
    - package-lock.json
    - trigger.config.ts
    - src/schemas/client-config.ts
decisions:
  - "Fonte baixada de google/fonts (Inter variable TTF) em vez de rsms/inter — URL do rsms/inter retornou HTML, google/fonts retornou binário TTF válido"
  - "npm install com --legacy-peer-deps — @andresaya/edge-tts@1.8.0 tem peer dep TypeScript ^5, projeto usa TypeScript 6 (sem breaking change real)"
  - "clientId validado com regex /^[a-zA-Z0-9_-]+$/ em ClientConfigSchema — threat model requer prevenção de path traversal em keys R2"
metrics:
  duration: "~8 minutos"
  completed_date: "2026-04-14"
  tasks_completed: 8
  files_changed: 10
---

# Phase 3 Plan 1: Infraestrutura de Mídia — Build Extensions, Python Script e Helpers

**One-liner:** Pillow via @trigger.dev/python com paleta por nicho, font Inter-Bold, r2-keys helper e image-generator TypeScript wrapper — tudo pronto para as tasks de imagem e carrossel.

## What Was Built

### 1. Dependências npm instaladas
- `@trigger.dev/python@4.4.3` — build extension oficial para executar Python no container Trigger.dev
- `@andresaya/edge-tts@1.8.0` — TTS TypeScript nativo para a video-task (Phase 3 Plan 3)
- `fluent-ffmpeg@2.1.3` + `@types/fluent-ffmpeg` — API Node.js para FFmpeg

### 2. `requirements.txt`
Pillow>=10.0.0 — única dependência Python necessária.

### 3. `trigger.config.ts` atualizado
Build extensions `ffmpeg()` e `pythonExtension()` declaradas. O container de deploy terá FFmpeg (via apt) e Python + Pillow (via pip/venv) disponíveis automaticamente.

### 4. `src/schemas/client-config.ts` atualizado
- `instagramHandle: z.string().optional()` — rodapé D-07
- `clientId` com regex `/^[a-zA-Z0-9_-]+$/` — previne path traversal em keys R2 (threat model)

### 5. `src/python/generate_image.py`
Script Pillow completo com:
- Paleta de cores por nicho: saude/emagrecimento (verde creme), negocios (azul/dourado), fallback (branco/azul)
- Font loading: Inter-Bold.ttf → DejaVuSans → load_default()
- Word wrap automático (max_width = width - 120px)
- Tamanho de fonte dinâmico: 72/56/44/36px baseado no comprimento do texto
- Linha decorativa accent 200x4px abaixo do texto (D-04)
- Rodapé `@handle` com 60% opacidade, canto inferior direito (D-07)
- Input via `json.loads(sys.argv[1])` — nunca eval() (threat model)
- Output: base64 PNG em stdout; logs em stderr

### 6. `src/media/r2-keys.ts`
`makeR2Key(clientId, ext)` — gera key `{clientId}/{YYYY-MM-DD}/{uuid32}.{ext}` conforme D-16.

### 7. `src/media/image-generator.ts`
`generateImage(params: ImageParams): Promise<Buffer>` — wrapper TypeScript que invoca o script Python via `python.runScript` e retorna Buffer PNG.

## Verification Results

| Critério | Status |
|----------|--------|
| `npm ls @trigger.dev/python @andresaya/edge-tts fluent-ffmpeg` — 3 instaladas | PASS |
| `requirements.txt` com `Pillow>=10.0.0` | PASS |
| `trigger.config.ts` com ffmpeg() e pythonExtension() | PASS |
| `instagramHandle` opcional no ClientConfigSchema | PASS |
| Script Python gera PNG válido via smoke test | PASS |
| `makeR2Key` retorna formato correto (6 testes) | PASS |
| `image-generator.ts` exporta `generateImage` tipado | PASS |
| `npx tsc --noEmit` sem erros | PASS |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `--legacy-peer-deps` para resolver conflito de peer dependency**
- **Found during:** Task 1 (npm install)
- **Issue:** `@andresaya/edge-tts@1.8.0` declara `peerDependency` de TypeScript `^5.0.0`, mas o projeto usa TypeScript 6. O npm recusou a instalação.
- **Fix:** `npm install --legacy-peer-deps` — TypeScript 6 é retrocompatível; nenhum breaking change real esperado.
- **Files modified:** package.json, package-lock.json
- **Commit:** bbf0e92

**2. [Rule 1 - Bug] Fonte Inter-Bold.ttf do repositório rsms/inter retornou HTML**
- **Found during:** Task 5 (download da fonte)
- **Issue:** `curl` da URL do rsms/inter (`InterDisplay-Bold.ttf`) baixou arquivo HTML (redirecionamento que falhou), não o binário TTF.
- **Fix:** Baixar de `google/fonts` — `Inter[opsz,wght].ttf` é um variable font TTF válido que o Pillow carrega corretamente.
- **Files modified:** src/python/fonts/Inter-Bold.ttf
- **Commit:** 74c18dd

**3. [Rule 2 - Security] Adicionada validação regex ao clientId**
- **Found during:** Task 4 (schema update) — threat model indica path traversal como ameaça
- **Issue:** Threat model do plano lista path traversal via clientId em key R2 como ameaça medium. O schema original não tinha regex no clientId.
- **Fix:** Adicionado `z.string().regex(/^[a-zA-Z0-9_-]+$/)` ao clientId — garante que o campo nunca conterá `/` ou `..`.
- **Files modified:** src/schemas/client-config.ts
- **Commit:** 33c2a9c

## Known Stubs

Nenhum. Todos os módulos criados têm implementação funcional completa.

## Threat Flags

Nenhuma nova superfície de segurança introduzida além das já documentadas no threat model do plano.

## Self-Check: PASSED
