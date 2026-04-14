# Phase 5: Orquestração — Research

**Researched:** 2026-04-14
**Domain:** Trigger.dev task orchestration (triggerAndWait / subtask chaining) + pipeline-run wiring
**Confidence:** HIGH — interface contracts já definidos em `docs/interface-contracts.md` pela Phase 4.5; padrões Trigger.dev confirmados via codebase existente

---

## Executive Summary

- **Todas as interfaces entre tasks já estão documentadas.** `docs/interface-contracts.md` define as 3 traduções obrigatórias que pipeline-run deve fazer (format mapping, script-to-slides, field rename). Não há ambiguidade de contrato.
- **Trigger.dev usa `triggerAndWait()` para encadear subtasks dentro de uma task pai.** O retorno é o valor retornado pelo `run()` da subtask. Padrão confirmado no projeto: todas as 5 tasks existentes usam `task({ id, run })`.
- **Leitura de config do cliente:** não há database. Config existe como JSON + env vars. A task recebe `clientId` e deve ler o config via um mecanismo definido nesta phase. Opções: (a) receber `clientConfig` completo no payload, (b) ler de um arquivo JSON por convenção `clients/{clientId}/config.json`, (c) ler env vars estruturadas. Recomendado: **receber `clientConfig` no payload** — mais simples para MVP, sem I/O de filesystem no container.
- **Roteamento de formato:** switch/case simples em `generatedContent.format` — `"image"` → `imageTask`, `"carousel"` → `carouselTask`, `"video"` → `videoTask` (com tradução para `"reel"` antes de publish).
- **Tratamento de erros:** cada `triggerAndWait()` pode lançar. Envolver em try/catch com logger + rethrow garante que falhas são capturadas e reportadas (Success Criterion 3).

---

## Trigger.dev: triggerAndWait Pattern

### Como chamar subtask de dentro de task pai

```typescript
import { task } from "@trigger.dev/sdk";
import { imageTask } from "./image-task.js";

export const pipelineRun = task({
  id: "pipeline-run",
  run: async (payload: { clientConfig: unknown }) => {
    // Chama subtask e aguarda resultado
    const result = await imageTask.triggerAndWait({
      script: "...",
      clientConfig: payload.clientConfig,
    });

    if (!result.ok) {
      throw new Error(`image-task falhou: ${result.error}`);
    }

    return result.output; // { url: string }
  },
});
```

### Padrão de resultado

`triggerAndWait()` retorna `{ ok: true, output: T }` ou `{ ok: false, error: string }`.

Verificar `result.ok` antes de usar `result.output` — nunca assumir sucesso.

### IDs das tasks existentes

| Task | ID Trigger.dev | Arquivo |
|------|---------------|---------|
| generate-content | `"generate-content"` | `trigger/generate-content.ts` |
| image-task | `"image-task"` | `trigger/image-task.ts` |
| carousel-task | `"carousel-task"` | `trigger/carousel-task.ts` |
| video-task | `"video-task"` | `trigger/video-task.ts` |
| publish-task | `"publish-task"` | `trigger/publish-task.ts` |

---

## Interface Contracts (resumo de `docs/interface-contracts.md`)

### Contract 1: Format Translation
```typescript
const publishFormat = generatedContent.format === "video" ? "reel" : generatedContent.format;
```

### Contract 2: Script-to-Slides
```typescript
function scriptToSlides(script: string): string[] {
  let slides = script.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 0);
  if (slides.length < 3) slides = script.split(/[,;]\s+/).filter(s => s.trim().length > 0);
  if (slides.length > 15) {
    const merged: string[] = [];
    for (let i = 0; i < slides.length; i += 2) {
      merged.push(i + 1 < slides.length ? slides[i] + " " + slides[i + 1] : slides[i]);
    }
    slides = merged;
  }
  return slides;
}
```

### Contract 3: Field Rename
- `image-task` → `{ url }` → publish como `{ mediaUrl }`
- `carousel-task` → `{ urls }` → publish como `{ mediaUrls }`
- `video-task` → `{ url }` → publish como `{ mediaUrl }` (+ format "reel")

---

## Client Config Loading Strategy

**Decisão para MVP:** pipeline-run recebe `clientConfig: unknown` no payload — mesma assinatura das tasks existentes.

**Rationale:**
- Todas as tasks existentes recebem `clientConfig` no payload e validam via `ClientConfigSchema.safeParse()`.
- Não há filesystem no container Trigger.dev para leitura de JSON externo sem configuração adicional.
- Para Phase 6 (agendamento), o scheduler passará `clientConfig` ao disparar `pipeline-run` — contrato uniforme.
- Zero infraestrutura nova para MVP de 1 cliente.

---

## Error Handling Pattern

```typescript
// Padrão recomendado para cada subtask call
let mediaResult;
try {
  const result = await someTask.triggerAndWait(payload);
  if (!result.ok) throw new Error(`someTask falhou: ${result.error}`);
  mediaResult = result.output;
} catch (error) {
  logger.error("pipeline falhou na etapa X", { error: String(error), clientId });
  throw error; // rethrow para Trigger.dev registrar failure
}
```

---

## Validation Architecture

### Integration Test Coverage (Nyquist)

- Pipeline-run deve ter **testes de integração** que validam os 3 roteamentos (image/carousel/video) com mocks das subtasks.
- Não chamar Gemini/Meta API real nos testes unitários — usar `vi.mock()` conforme padrão do projeto.
- Teste de roteamento: dado `format: "carousel"`, confirmar que `carouselTask.triggerAndWait()` foi chamado (não `imageTask` nem `videoTask`).
- Teste de tradução: dado `format: "video"`, confirmar que publish-task recebe `format: "reel"`.
- Teste de erro: dado subtask que falha, confirmar que erro é logado e relançado.

## RESEARCH COMPLETE
