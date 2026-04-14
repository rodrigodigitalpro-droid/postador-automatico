# Phase 4: Publicação — Research

**Researched:** 2026-04-13
**Domain:** Meta Graph API (Instagram Content Publishing) + Trigger.dev retry/logging
**Confidence:** HIGH (endpoints e parâmetros confirmados em documentação oficial Meta; Trigger.dev confirmado via docs oficiais)

---

## Executive Summary

- **Meta Graph API usa fluxo de dois passos para todos os formatos:** criar container (`POST /{ig-id}/media`) → publicar container (`POST /{ig-id}/media_publish`). Para vídeo/Reel há um terceiro passo assíncrono: aguardar status `FINISHED` antes de publicar. [VERIFIED: developers.facebook.com/docs/instagram-platform/content-publishing/]
- **Rate limit de publicação:** 100 posts em 24h por conta Instagram (carrossel = 1 post). Limite separado de chamadas à API: 200 chamadas/hora por conta (reduzido de 5.000 em 2025). [VERIFIED: developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media_publish/]
- **Tokens expiram em 60 dias:** long-lived user access tokens precisam ser renovados antes de expirar — o sistema precisa de estratégia de refresh ou usar System User tokens (não expiram). [VERIFIED: developers.facebook.com/docs/instagram-platform/reference/access_token/]
- **Trigger.dev já tem retry configurado globalmente** em `trigger.config.ts` (maxAttempts: 3, backoff exponencial). `publish-task` pode herdar ou sobrescrever com configuração própria. `AbortTaskRunError` já está em uso no projeto (ver `image-task.ts`). [VERIFIED: codebase grep]
- **Monitoramento de tentativas via `metadata.set()`** do SDK Trigger.dev permite gravar status `tentativa / publicado / falhou` consultável no dashboard de runs. `logger.info()` cria logs estruturados pesquisáveis. [VERIFIED: trigger.dev/docs/runs/metadata]

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| PUB-01 | publish-task publica imagem única no Instagram via Meta Graph API | Endpoints documentados: POST /{ig-id}/media (image_url) + POST /{ig-id}/media_publish |
| PUB-02 | publish-task publica carrossel (fluxo multi-step: upload cada imagem → container → publish) | Fluxo 3 passos documentado: N containers filhos + 1 container CAROUSEL + media_publish |
| PUB-03 | publish-task publica Reel (upload container com video_url → publish) | Fluxo assíncrono documentado: container REELS + poll status FINISHED + media_publish |
| PUB-04 | Retry automático em caso de falha na API de publicação | Trigger.dev retry nativo + AbortTaskRunError para erros fatais — padrão já no projeto |
| PUB-05 | Registro de status de cada publicação (publicado / falhou / tentativa) | metadata.set() + logger.info() do SDK Trigger.dev — dados visíveis no dashboard |
</phase_requirements>

---

## Meta Graph API — Instagram Publishing

### Image Publishing (PUB-01)

**Fluxo completo:**

```
Step 1: POST /v21.0/{ig-user-id}/media
  Params: image_url={URL_PUBLICA_R2}, caption={legenda+hashtags}, access_token={token}
  Response: { "id": "IG_CONTAINER_ID" }

Step 2: POST /v21.0/{ig-user-id}/media_publish
  Params: creation_id={IG_CONTAINER_ID}, access_token={token}
  Response: { "id": "IG_MEDIA_ID" }
```

**Requisitos da imagem:**
- Deve estar em URL pública (R2 já entrega isso)
- Tamanho máximo: 8 MB [VERIFIED: error code 2207004]
- Caption: máx 2.200 chars, 30 hashtags, 20 @mentions [VERIFIED: docs Meta]
- Aspecto: 4:5 a 1.91:1 (quadrado 1:1 gerado na Phase 3 = dentro do range)

Para imagem, o container fica `FINISHED` quase imediatamente — não é necessário aguardar poll de status. [ASSUMED: baseado em comportamento documentado de que images não precisam de processamento assíncrono como vídeos]

**Parâmetros opcionais úteis:**
- `alt_text` — texto alternativo para acessibilidade (novidade Mar/2025)
- `location_id` — ID de uma Facebook Page para geolocalização

[VERIFIED: developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media/]

---

### Carousel Publishing (PUB-02)

**Fluxo completo (3 passos):**

```
Step 1: Para cada slide (até 10):
  POST /v21.0/{ig-user-id}/media
  Params: image_url={URL_R2_SLIDE_N}, is_carousel_item=true, access_token={token}
  Response: { "id": "CHILD_CONTAINER_ID_N" }

Step 2: Criar container pai:
  POST /v21.0/{ig-user-id}/media
  Params: media_type=CAROUSEL,
          children={CHILD_ID_1,CHILD_ID_2,...},
          caption={legenda+hashtags},
          access_token={token}
  Response: { "id": "CAROUSEL_CONTAINER_ID" }

Step 3: Publicar:
  POST /v21.0/{ig-user-id}/media_publish
  Params: creation_id={CAROUSEL_CONTAINER_ID}, access_token={token}
  Response: { "id": "IG_MEDIA_ID" }
```

**Limitações:**
- Máximo 10 itens por carrossel [VERIFIED: docs Meta]
- Mínimo 2 itens — error 2207028 se menos de 2 [VERIFIED: error codes]
- `children` é array de IDs — no corpo da requisição como JSON ou comma-separated
- Caption vai no container pai, não nos containers filhos
- Carrossel conta como 1 post no rate limit de 100/dia

[VERIFIED: developers.facebook.com/docs/instagram-platform/content-publishing/]

---

### Reel Publishing (PUB-03)

**Fluxo completo (com poll assíncrono):**

```
Step 1: Criar container de vídeo:
  POST /v21.0/{ig-user-id}/media
  Params: media_type=REELS,
          video_url={URL_PUBLICA_R2},
          caption={legenda+hashtags},
          access_token={token}
  Response: { "id": "REEL_CONTAINER_ID" }

Step 2: Aguardar processamento (poll a cada 30-60s, máx 5 minutos):
  GET /v21.0/{REEL_CONTAINER_ID}?fields=status_code&access_token={token}
  Response: { "status_code": "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" }
  → Repetir até status_code === "FINISHED"
  → Se "ERROR": falha não-retriável (criar novo container)
  → Se "EXPIRED" (após 24h): falha definitiva

Step 3: Publicar quando FINISHED:
  POST /v21.0/{ig-user-id}/media_publish
  Params: creation_id={REEL_CONTAINER_ID}, access_token={token}
  Response: { "id": "IG_MEDIA_ID" }
```

**Specs de vídeo aceitas pela Meta API:**
- Container: MOV ou MP4 (MPEG-4 Part 14)
- Codec vídeo: H264 ou HEVC, progressive scan, closed GOP, 4:2:0
- Aspecto: 9:16 recomendado (Phase 3 gera 1080x1920 = exato)
- Duração: 5–90 segundos (Phase 3 já respeita MEDIA-04)
- Codec áudio: AAC, 48kHz máx, mono ou stereo, 128kbps
- Frame rate: 23–60 FPS
- Bitrate: VBR, máx 25 Mbps
- Tamanho: máx 100 MB (Phase 3 já respeita MEDIA-04)
- Moov atom deve estar no início do arquivo (FFmpeg faz isso por padrão com `-movflags +faststart`)

[VERIFIED: múltiplas fontes cruzadas — developers.facebook.com + getphyllo.com/post/a-complete-guide-to-the-instagram-reels-api]

**Ponto crítico para o poll de status no Trigger.dev:** O `maxDuration` da task está configurado como 300s no `trigger.config.ts`. O poll do Reel pode levar até 5 minutos (300s) — a task precisa do `maxDuration` aumentado ou usar `retry.onThrow` para separar o poll em tentativas distintas. [VERIFIED: trigger.config.ts lido no projeto]

---

### Authentication & Tokens

**Tipos de token para uso server-side:**

| Tipo | Validade | Uso Recomendado |
|------|----------|----------------|
| Short-lived User Access Token | 1 hora | Nunca usar em produção |
| Long-lived User Access Token | 60 dias | Opção para MVP — requer refresh periódico |
| System User Access Token | Não expira | Ideal para produção automatizada |

**Permissões necessárias (Instagram Login for Business — fluxo recomendado 2025):**
- `instagram_business_basic`
- `instagram_business_content_publish`

**Permissões para Facebook Login for Business (alternativo):**
- `instagram_basic`
- `instagram_content_publish`
- `pages_read_engagement`

**Fluxo de obtenção de long-lived token:**
```
GET graph.instagram.com/access_token
  ?grant_type=ig_exchange_token
  &client_id={APP_ID}
  &client_secret={APP_SECRET}
  &access_token={SHORT_LIVED_TOKEN}
```

**Padrão já adotado no projeto:** `accessTokenEnvVar` no schema armazena o NOME da env var, nunca o token. O token é lido em runtime via `process.env[config.instagram.accessTokenEnvVar]`. [VERIFIED: src/schemas/client-config.ts + STATE.md key decisions]

[VERIFIED: developers.facebook.com/docs/instagram-platform/reference/access_token/]

---

### Rate Limits & Quotas

| Limite | Valor | Escopo |
|--------|-------|--------|
| Publicações por conta/dia | 100 posts (carrossel = 1) | Por conta Instagram |
| Chamadas à API | 200 calls/hora | Por conta Instagram (reduzido em 2025) |
| Itens por carrossel | 10 máximo, 2 mínimo | Por post |
| Caption | 2.200 chars | Por post |
| Hashtags | 30 máximo | Por caption |
| @mentions | 20 máximo | Por caption |
| Container expira | 24 horas | Após criação, se não publicado |

**Verificar uso atual:**
```
GET /v21.0/{ig-user-id}/content_publishing_limit
  ?fields=config,quota_usage
  &access_token={token}
```

[VERIFIED: developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media_publish/]

---

## Retry Strategy (PUB-04)

### Trigger.dev Built-in Retry

O projeto já tem configuração global em `trigger.config.ts`:
```typescript
retries: {
  enabledInDev: false,
  default: {
    maxAttempts: 3,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    factor: 2,
    randomize: true,
  },
}
```

A `publish-task` pode sobrescrever com configuração própria (mesma sintaxe que `image-task.ts`):
```typescript
export const publishTask = task({
  id: "publish-task",
  retry: {
    maxAttempts: 5,        // Mais tentativas para publicação
    factor: 2,
    minTimeoutInMs: 2000,  // Começar com 2s pois Meta API é lenta
    maxTimeoutInMs: 30000, // Máx 30s entre tentativas
    randomize: true,
  },
  run: async (payload) => { ... }
});
```

**`retry.onThrow` para controle fino dentro da task** (ex: poll de status do Reel):
```typescript
import { retry } from "@trigger.dev/sdk";

const result = await retry.onThrow(
  async ({ attempt }) => {
    const status = await checkContainerStatus(containerId, token);
    if (status === "ERROR") throw new AbortTaskRunError("Container falhou no processamento");
    if (status !== "FINISHED") throw new Error(`Status ainda: ${status}`);
    return status;
  },
  { maxAttempts: 10, minTimeoutInMs: 30000, maxTimeoutInMs: 60000 }
);
```

[VERIFIED: trigger.dev/docs/errors-retrying]

---

### Error Classification (retryable vs fatal)

**Erros RETRYÁVEIS (lançar `Error` normal — permite retry da task):**

| Código Meta | Descrição | Ação |
|-------------|-----------|------|
| 5xx HTTP | Erro no servidor Meta | Retry com backoff |
| Timeout de rede | Conexão interrompida | Retry com backoff |
| 2207003 | Demora no download da mídia | Retry após espera |
| 2207032 | Falha na criação do media — tentar novamente | Retry criando novo container |
| 2207053 | Erro de upload desconhecido (vídeo) | Retry criando novo container |
| 2207009 | Mídia não pronta para publicação | Aguardar FINISHED e retry |
| status `IN_PROGRESS` | Container ainda processando | Poll e retry |

**Erros FATAIS (lançar `AbortTaskRunError` — não retenta):**

| Código Meta | Descrição | Motivo Fatal |
|-------------|-----------|-------------|
| 190 | Token inválido ou expirado | Requer ação humana para renovar token |
| 2207050 | Conta Instagram restrita | Requer resolução no app Instagram |
| 2207004 / 36000 | Imagem > 8 MB | Erro de conteúdo, não transitório |
| 2207005 / 36001 | Formato de imagem não suportado | Erro de conteúdo |
| 2207010 / 36004 | Caption excede 2.200 chars | Erro de conteúdo |
| 2207023 | Media type inválido | Erro de payload |
| 2207028 | Carrossel com < 2 ou > 10 itens | Erro de payload |
| 9 / 2207042 | Limite diário de publicações atingido | Aguardar próximo dia — não adianta retryar |
| 4 | Ação sinalizada como spam | Requer investigação |
| status `ERROR` | Container falhou no processamento | Novo container seria necessário |
| status `EXPIRED` | Container expirou (> 24h) | Novo container seria necessário |

[VERIFIED: developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes/]

**Padrão de classificação (já adotado no projeto em `image-task.ts`):**
```typescript
import { AbortTaskRunError } from "@trigger.dev/sdk";

// Dentro do catch da chamada Meta API:
if (isFatalError(errorCode)) {
  throw new AbortTaskRunError(`Erro fatal Meta API ${errorCode}: ${message}`);
}
throw new Error(`Erro transitório Meta API ${errorCode}: ${message}`); // vai retryar
```

---

## Status Tracking (PUB-05)

### Logging em Trigger.dev

**Dois mecanismos complementares disponíveis no SDK:**

#### 1. `logger` — logs estruturados pesquisáveis no dashboard

```typescript
import { logger } from "@trigger.dev/sdk";

// Registrar cada tentativa
logger.info("Tentativa de publicação iniciada", {
  clientId: config.clientId,
  format: payload.format,
  attempt: ctx.run.attempt?.number,
});

// Registrar sucesso
logger.info("Publicação concluída", {
  clientId: config.clientId,
  instagramMediaId: mediaId,
  status: "publicado",
});

// Registrar falha
logger.error("Falha na publicação", {
  clientId: config.clientId,
  errorCode: err.code,
  status: "falhou",
});
```

#### 2. `metadata.set()` — dados estruturados consultáveis via API e dashboard

```typescript
import { metadata } from "@trigger.dev/sdk";

// No início da tentativa
metadata.set("status", "tentativa");
metadata.set("attempt", ctx.run.attempt?.number);
metadata.set("format", payload.format);
metadata.set("clientId", config.clientId);

// Em caso de sucesso
metadata.set("status", "publicado");
metadata.set("instagramMediaId", mediaId);
metadata.set("publishedAt", new Date().toISOString());

// Em caso de falha definitiva
metadata.set("status", "falhou");
metadata.set("errorCode", err.code);
metadata.set("errorMessage", err.message);
```

**Estrutura de metadata recomendada para `publish-task`:**
```typescript
{
  status: "tentativa" | "publicado" | "falhou",
  format: "image" | "carousel" | "reel",
  clientId: string,
  attempt: number,
  instagramMediaId?: string,    // preenchido só em sucesso
  errorCode?: string,           // preenchido só em falha
  errorMessage?: string,        // preenchido só em falha
  publishedAt?: string,         // ISO 8601, preenchido só em sucesso
}
```

**Limite:** 256KB de metadata por run — amplamente suficiente para este uso.

[VERIFIED: trigger.dev/docs/runs/metadata + trigger.dev/docs/logging]

---

## Technical Decisions

### Decisão 1: Uma task unificada (`publish-task`) ou três tasks separadas?

**Opções:**
- A) Uma `publish-task` com switch interno por formato
- B) Três tasks: `publish-image-task`, `publish-carousel-task`, `publish-reel-task`

**Recomendação: Opção A — uma `publish-task` unificada**

Justificativa:
- O payload já traz o `format` decidido pela Phase 2 (generate-content)
- A lógica de retry, logging e token são idênticos para os três formatos
- O orquestrador da Phase 5 (`pipeline-run`) terá uma interface uniforme
- Reduz o número de Trigger.dev tasks (custo de complexidade)
- Padrão já adotado nas tasks de mídia (image-task, carousel-task, video-task são tasks separadas porque executam coisas fundamentalmente diferentes — publish executa a mesma operação Meta API para todos)

**Estrutura interna:**
```typescript
export const publishTask = task({
  id: "publish-task",
  run: async (payload: PublishPayload) => {
    switch (payload.format) {
      case "image":    return await publishImage(payload, token);
      case "carousel": return await publishCarousel(payload, token);
      case "reel":     return await publishReel(payload, token);
    }
  }
});
```

### Decisão 2: Como lidar com o poll de status do Reel (processo assíncrono)?

**Problema:** O container de Reel pode levar até 5 minutos para processar. O `maxDuration` atual é 300s — justo no limite. Se o Trigger.dev matar a task por timeout, o container pode ter sido criado mas nunca publicado.

**Opções:**
- A) Aumentar `maxDuration` da `publish-task` para 600s (10 min)
- B) Usar `retry.onThrow` com intervalos de 30s dentro da mesma task
- C) Separar em duas tasks: `create-reel-container-task` e `publish-reel-task`

**Recomendação: Opção A (aumentar maxDuration para 600s) + Opção B (retry.onThrow para poll)**

O poll usa `retry.onThrow` com `maxAttempts: 10, minTimeoutInMs: 30000` (máx 5 min de espera). A task tem `maxDuration: 600` para garantir que o poll caiba sem ultrapassar o timeout. Isso é mais simples que criar tasks separadas para Phase 4, mantendo o design coeso. [ASSUMED: que Trigger.dev free tier suporta maxDuration de 600s — verificar limite do plano]

### Decisão 3: Como passar o access token para a publish-task?

**Padrão já estabelecido:** O `clientConfig` no payload contém `instagram.accessTokenEnvVar` (nome da env var). A task faz `process.env[config.instagram.accessTokenEnvVar]` em runtime.

Esse padrão já foi validado em Phase 1 (FUND-04) e está no schema. Manter o mesmo padrão — sem mudanças.

### Decisão 4: Qual URL base da API usar?

**Usar versão explícita:** `https://graph.facebook.com/v21.0/` (versão mais recente confirmada disponível). Evitar `/v` sem número pois o comportamento pode mudar sem aviso. [ASSUMED: v21.0 como versão mais recente — verificar na documentação Meta antes de codificar]

---

## Security Considerations

### Token Storage
- **Padrão do projeto:** `accessTokenEnvVar` armazena o NOME da variável de ambiente, nunca o token. O token real fica como Trigger.dev Secret. [VERIFIED: src/schemas/client-config.ts]
- **Nunca logar o token:** O `logger.info()` e `metadata.set()` não devem incluir o access token — apenas `clientId` e resultado.
- **Long-lived tokens expiram em 60 dias:** O sistema MVP precisará de renovação manual ou alertas antes da expiração. Para produção, System User tokens (não expiram) são preferíveis.

### API Key Rotation
- O `accessTokenEnvVar` permite trocar o token sem mudar código — basta atualizar o Trigger.dev Secret com o mesmo nome.

### Exposure Risks
- A URL R2 da mídia é pública — qualquer pessoa com a URL pode acessar a mídia antes da publicação. Isso é necessário pois a Meta API busca a mídia da URL. Mitigação: usar `makeR2Key()` com UUID aleatório (já implementado em Phase 3).
- Erro na classificação de erros fatais vs retryáveis pode causar tentativas repetidas de publicação — resultando em posts duplicados. A classificação deve ser conservadora.

### ASVS Applicability

| ASVS Category | Aplicável | Controle |
|---------------|-----------|---------|
| V2 Authentication | Não (server-to-server com token) | — |
| V3 Session Management | Não | — |
| V4 Access Control | Sim | `accessTokenEnvVar` pattern — token nunca em código |
| V5 Input Validation | Sim | Zod para payload da publish-task |
| V6 Cryptography | Não (Meta API usa OAuth tokens, não criptografia custom) | — |

---

## Validation Architecture

### Estratégia sem conta Instagram real

Para testar PUB-01 a PUB-05 sem uma conta real de produção:

**Nível 1: Mocks de API (testes unitários com Vitest)**
- Mockar `fetch` para retornar respostas simuladas da Meta API
- Testar classificação de erros (retryável vs fatal)
- Testar montagem correta dos parâmetros de cada formato
- Testar lógica de poll de status para Reel (simular IN_PROGRESS → FINISHED → PUBLISHED)

```typescript
// Exemplo de mock para Vitest
vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
  ok: true,
  json: async () => ({ id: "MOCK_CONTAINER_ID" }),
}));
```

**Nível 2: Meta Test Users (conta de desenvolvedor)**
- Meta permite criar apps de teste com contas de teste que podem publicar em modo sandbox
- A conta de teste não precisa de app review para permissões de publicação
- URL: developers.facebook.com → App → Roles → Test Users

**Nível 3: Smoke test em staging (conta Instagram real do desenvolvedor)**
- Para PUB-01, PUB-02, PUB-03: testar com conta Instagram Business pessoal
- Verificar manualmente que o post aparece no perfil

### Framework de testes existente
```
Framework: Vitest 3.x
Config: package.json scripts.test: "vitest run"
Quick run: npm test
Full suite: npm run test:coverage
```

### Mapa Requisito → Teste

| Req ID | Comportamento | Tipo de Teste | Comando | Arquivo |
|--------|---------------|---------------|---------|---------|
| PUB-01 | Publica imagem via Meta API | Unit (mock fetch) | `npm test -- publish` | `trigger/publish-task.test.ts` (a criar) |
| PUB-02 | Fluxo carousel 3 passos correto | Unit (mock fetch) | `npm test -- publish` | mesmo arquivo |
| PUB-03 | Poll de status Reel até FINISHED | Unit (mock fetch) | `npm test -- publish` | mesmo arquivo |
| PUB-04 | Retry em erro 5xx; AbortTaskRunError em erro fatal | Unit | `npm test -- publish` | mesmo arquivo |
| PUB-05 | metadata.set() chamado com status correto | Unit (spy) | `npm test -- publish` | mesmo arquivo |

### Wave 0 Gaps
- `trigger/publish-task.test.ts` — cobre PUB-01 a PUB-05
- Mock de `@trigger.dev/sdk` (metadata, logger, AbortTaskRunError) — conftest/setup compartilhado

---

## Risks & Unknowns

### Risco 1: App Review da Meta (CRÍTICO — bloqueante)
**O que pode acontecer:** A permissão `instagram_business_content_publish` pode exigir aprovação formal da Meta antes de funcionar com contas além do desenvolvedor. O processo de review pode levar dias ou ser rejeitado.
**Status atual:** STATE.md documenta "Meta API approval: aplicar para `instagram_business_content_publish` em paralelo com o desenvolvimento das fases iniciais" — verificar se a aplicação foi feita.
**Mitigação:** Usar conta de teste do desenvolvedor para validação técnica. O review só é necessário para publicar em contas de terceiros (clientes).

### Risco 2: maxDuration do Trigger.dev para poll de Reel
**O que pode acontecer:** Se o Trigger.dev free tier limitar `maxDuration` a menos de 600s, o poll pode ser interrompido antes de terminar, deixando o container criado mas não publicado.
**Mitigação:** Verificar o limite real do plano via dashboard Trigger.dev. Alternativa: separar criação de container e publicação em tasks distintas.

### Risco 3: Tokens expirados em 60 dias
**O que pode acontecer:** Long-lived tokens expiram silenciosamente. A task falha com erro 190 (fatal — AbortTaskRunError). O sistema para de publicar até intervenção manual.
**Mitigação:** Para MVP com 1 cliente: monitorar manualmente e renovar a cada 50 dias. Para produção: implementar System User tokens ou processo de refresh automático (fora do escopo da Phase 4).

### Risco 4: Rate limit de 200 calls/hora
**O que pode acontecer:** Com múltiplos clientes e chamadas de poll de Reel, o limite de 200 chamadas/hora por conta pode ser atingido.
**Mitigação:** Para MVP com 1-3 clientes e publicação de 1-2 posts/dia, o volume não atinge o limite. Monitorar `content_publishing_limit` se comportamento estranho ocorrer.

### Risco 5: URL R2 inacessível da Meta API
**O que pode acontecer:** Meta API tenta fazer download da mídia da URL R2. Se o bucket R2 tiver configuração de CORS restritiva ou a URL não for acessível externamente, o container falha com erro 2207003.
**Mitigação:** Phase 3 já configurou R2 com bucket público. Verificar que a URL retornada inclui o endpoint público correto (não o endpoint interno S3-compatible).

---

## Sources

### Primary (HIGH confidence — documentação oficial verificada)
- [Meta: Instagram Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/) — fluxos completos image, carousel, reel
- [Meta: IG User Media endpoint](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media/) — parâmetros de criação de containers
- [Meta: Media Publish endpoint](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media_publish/) — publicação e rate limits
- [Meta: Error Codes](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes/) — classificação de erros retryáveis vs fatais
- [Meta: Access Tokens](https://developers.facebook.com/docs/instagram-platform/reference/access_token/) — tipos de token e expiração
- [Trigger.dev: Errors & Retrying](https://trigger.dev/docs/errors-retrying) — retry property, AbortTaskRunError, retry.onThrow
- [Trigger.dev: Run Metadata](https://trigger.dev/docs/runs/metadata) — metadata.set(), metadata.current()
- [Trigger.dev: Logging](https://trigger.dev/docs/logging) — logger.info(), logger.error()
- `trigger.config.ts` do projeto — configuração global de retry confirmada
- `trigger/image-task.ts` do projeto — padrão de AbortTaskRunError confirmado
- `src/schemas/client-config.ts` — padrão accessTokenEnvVar confirmado

### Secondary (MEDIUM confidence — fontes técnicas verificadas com oficial)
- [Phyllo: Instagram Reels API Guide 2026](https://www.getphyllo.com/post/a-complete-guide-to-the-instagram-reels-api) — specs de vídeo cruzadas com Meta docs
- [Postproxy: Instagram Reels API Publishing Guide](https://postproxy.dev/blog/instagram-reels-api-publishing-guide/) — fluxo assíncrono de Reel

---

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Para imagem, container fica FINISHED imediatamente — poll não é necessário | Image Publishing | Imagens poderiam precisar de poll; adicionar poll defensivo é opção segura |
| A2 | Trigger.dev free tier suporta maxDuration de 600s | Technical Decisions | Se limitado a 300s, poll de Reel pode não caber — separar em tasks |
| A3 | v21.0 é a versão mais recente da Graph API | Technical Decisions | Versão incorreta pode ter comportamento diferente — verificar em developers.facebook.com |
| A4 | System User tokens são a solução para tokens que não expiram | Authentication | Requer Business Manager com acesso ao app Meta — pode precisar de configuração adicional |
