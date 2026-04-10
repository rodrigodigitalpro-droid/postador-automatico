# Phase 1: Fundação - Research

**Researched:** 2026-04-10
**Domain:** Trigger.dev v3 (TypeScript cloud tasks) + Cloudflare R2 (S3-compatible storage) + Zod (schema validation) + secrets management
**Confidence:** HIGH (stack verificado no registry npm e documentação oficial)

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FUND-01 | Schema de configuração do cliente (nicho, tom de voz, idioma, frequência, modo de agendamento, credenciais Instagram) | Zod v4 com `z.object()` + `z.infer<>` — padrão confirmado via npm + docs |
| FUND-02 | Trigger.dev configurado com projeto TypeScript e ambiente de produção na nuvem | Trigger.dev v4.4.3 com CLI `npx trigger.dev@latest deploy` — verificado via npm registry |
| FUND-03 | Cloudflare R2 configurado com bucket público e cliente S3-compatible funcional | `@aws-sdk/client-s3` v3.1028.0 com endpoint customizado — padrão confirmado via docs Cloudflare |
| FUND-04 | Variáveis de ambiente gerenciadas de forma segura (API keys, credenciais) | Trigger.dev Environment Variables dashboard + `process.env` em runtime — verificado via docs |
</phase_requirements>

---

## Summary

A Phase 1 establece a infraestrutura completa para que as fases subsequentes possam executar tasks na nuvem, acessar storage e ler configurações de clientes de forma segura. São quatro domínios independentes que podem ser implementados em paralelo: Trigger.dev setup, R2 setup, schema de config do cliente e gestão de secrets.

O projeto ainda não tem nenhum arquivo de código-fonte — é um repositório vazio com apenas planejamento. Portanto o Wave 0 precisa criar a estrutura completa do projeto TypeScript: `package.json`, `tsconfig.json`, `trigger.config.ts` e o primeiro task de teste antes de qualquer implementação.

A escolha de stack já está bloqueada pelo STATE.md e ROADMAP.md: Trigger.dev v3/v4 + `@aws-sdk/client-s3` + Zod. Não há alternativas a pesquisar. O foco da pesquisa é saber exatamente como configurar cada componente.

**Recomendação primária:** Inicializar com `npx trigger.dev@latest init` a partir do zero, adicionar R2 client via AWS SDK v3, definir schema Zod para config do cliente, e subir todos os secrets no dashboard do Trigger.dev antes do primeiro deploy.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@trigger.dev/sdk` | 4.4.3 | SDK para definir e acionar tasks | Versão latest verificada — é o runtime do projeto inteiro |
| `trigger.dev` (CLI) | 4.4.3 | CLI para init/dev/deploy | Mesmo pacote, instalado como ferramenta de desenvolvimento |
| `@aws-sdk/client-s3` | 3.1028.0 | Upload/download de arquivos no R2 | R2 é S3-compatible; AWS SDK v3 é a solução padrão confirmada no docs Cloudflare |
| `@aws-sdk/s3-request-presigner` | 3.1028.0 | Gerar URLs presigned para acesso público | Necessário para construir a URL pública após upload |
| `zod` | 4.3.6 | Validação de schema + type inference | Peer dependency do próprio `@trigger.dev/sdk`; TypeScript-first |
| `typescript` | 6.0.2 | Linguagem | Requerido pelo ecossistema inteiro |

[VERIFIED: npm registry — npm view @trigger.dev/sdk version, npm view @aws-sdk/client-s3 version, npm view zod version, npm view typescript version — todos em 2026-04-10]

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `@trigger.dev/build` | 4.4.3 | Build extensions (FFmpeg, syncEnvVars) | Necessário para fases 3+ que precisam de FFmpeg na imagem de deploy |
| `@types/node` | latest | Type definitions do Node.js | Sempre em projetos TypeScript com Node |

[VERIFIED: npm registry]

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@aws-sdk/client-s3` | `aws4fetch` | `aws4fetch` é melhor para Cloudflare Workers (sem browser APIs), mas o projeto roda em Trigger.dev/Node.js — AWS SDK v3 é correto aqui |
| Zod v4 | Yup / Joi | Zod é peer dependency do Trigger.dev SDK; elimina uma dependência extra |
| R2 custom domain | r2.dev subdomain | r2.dev é rate-limited e apenas para desenvolvimento; Meta API vai buscar vídeos diretamente — custom domain é obrigatório para produção |

**Installation:**

```bash
npm install @trigger.dev/sdk @aws-sdk/client-s3 @aws-sdk/s3-request-presigner zod
npm install --save-dev trigger.dev typescript @types/node @trigger.dev/build
```

[VERIFIED: npm registry — pacotes existem e versões confirmadas]

---

## Architecture Patterns

### Recommended Project Structure

```
postador-automatico/
├── trigger/
│   ├── test-task.ts         # task de smoke test (FUND-02)
│   └── index.ts             # barrel opcional
├── src/
│   └── schemas/
│       └── client-config.ts # schema Zod do cliente (FUND-01)
├── trigger.config.ts        # configuração do projeto Trigger.dev
├── tsconfig.json
├── package.json
└── .gitignore               # garantir que .env nunca seja versionado
```

O diretório `trigger/` é onde o Trigger.dev procura tasks por padrão. Qualquer `.ts` exportando um `task()` nesse diretório é automaticamente detectado pelo CLI.

### Pattern 1: Definição de Task

**O que é:** Estrutura básica de uma task Trigger.dev v3/v4.
**Quando usar:** Para TODAS as tasks do projeto (test task, media tasks, publish task, etc.)

```typescript
// trigger/test-task.ts
// Source: https://trigger.dev/docs/quick-start
import { task } from "@trigger.dev/sdk";

export const testTask = task({
  id: "test-task",           // ID único — aparece no dashboard
  run: async (payload: { message: string }) => {
    console.log("Rodando na nuvem:", payload.message);
    return { success: true, message: payload.message };
  },
});
```

[VERIFIED: trigger.dev/docs/quick-start + npm registry]

### Pattern 2: trigger.config.ts mínimo para este projeto

```typescript
// trigger.config.ts
// Source: https://trigger.dev/docs/v3/trigger-config
import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: "<project-ref-do-dashboard>",
  dirs: ["./trigger"],
  runtime: "node",
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
});
```

[VERIFIED: trigger.dev/docs/v3/trigger-config]

### Pattern 3: Cliente R2 com AWS SDK v3

```typescript
// src/r2-client.ts
// Source: https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  await r2.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME!,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  // URL pública após configurar custom domain no dashboard R2
  return `https://${process.env.R2_PUBLIC_DOMAIN}/${key}`;
}
```

[VERIFIED: developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/]

### Pattern 4: Schema Zod para configuração do cliente

```typescript
// src/schemas/client-config.ts
// Source: zod.dev + requirement FUND-01
import { z } from "zod";

export const ClientConfigSchema = z.object({
  // Identidade do cliente
  clientId: z.string().min(1),
  nicho: z.string().min(1),                         // ex: "fitness", "culinária"
  tom: z.enum(["formal", "casual", "inspirador", "humoristico"]),
  idioma: z.enum(["pt-BR", "en-US", "es-ES"]),

  // Agendamento
  frequencia: z.number().int().min(1).max(7),       // posts por semana
  modoAgendamento: z.enum(["manual", "ia-sem-dados", "ia-com-dados"]),
  horariosFixos: z.array(z.string()).optional(),     // ["09:00", "18:00"] — usado se modo=manual

  // Credenciais Instagram (lidas de env vars, não hardcoded)
  instagram: z.object({
    pageId: z.string().min(1),
    accessTokenEnvVar: z.string().min(1),           // nome da env var, não o valor!
  }),
});

export type ClientConfig = z.infer<typeof ClientConfigSchema>;

// Uso:
// const config = ClientConfigSchema.parse(rawJson);  // throws em erro
// const result = ClientConfigSchema.safeParse(rawJson); // retorna {success, data/error}
```

[VERIFIED: zod.dev/api — confirmado padrão z.object() + z.infer<>]

### Anti-Patterns to Avoid

- **Hardcoding credenciais no código:** Nunca `accessKey: "AKIA..."` — sempre `process.env.R2_ACCESS_KEY_ID`. Qualquer credencial hardcoded compromete a segurança e viola FUND-04.
- **Importar task code no backend:** Usar `import type { myTask }` (type-only import) quando acionar tasks de código não-task, para não bundar o código de task no servidor. [VERIFIED: trigger.dev docs]
- **Usar `@trigger.dev/sdk/v3`:** Sempre importar de `@trigger.dev/sdk` — o sub-path `/v3` estava em uso durante a beta e agora está depreciado. [VERIFIED: trigger.dev/docs/quick-start]
- **Passar secrets no payload da task:** Payloads são logados e visíveis no dashboard. Secrets devem vir de `process.env` dentro da task. [VERIFIED: trigger.dev/docs/deploy-environment-variables]
- **Usar r2.dev subdomain em produção:** Rate-limited e apenas para dev. Meta API vai buscar vídeos diretamente da URL pública — custom domain é obrigatório. [CITED: developers.cloudflare.com/r2/buckets/public-buckets/]

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Validação de schema em runtime | Parser manual com `if/typeof` | `zod` | Zod gera erros detalhados, type inference automático, compõe schemas |
| Retry de tasks com backoff | Loop manual com `setTimeout` | Configuração nativa `retry` no `task()` | Trigger.dev tem retry com exponential backoff já implementado |
| Upload com retry para R2 | Lógica manual de retry S3 | AWS SDK v3 (já tem retry embutido) | SDK tem retry automático em falhas de rede |
| Construção de URL pública R2 | Concatenação manual | `process.env.R2_PUBLIC_DOMAIN + "/" + key` | Simples — mas deve ser parametrizado por env var para não hardcodar domínio |
| Gerenciamento de secrets | Arquivo `.env` versionado | Trigger.dev Environment Variables (dashboard) | `.env` nunca deve entrar no git; Trigger.dev injeta vars antes de cada run |

**Key insight:** Neste projeto, a maior armadilha é reinventar o que o Trigger.dev já oferece nativamente (retries, scheduling, env vars, observability). Usar as primitivas da plataforma em vez de construir em cima.

---

## Common Pitfalls

### Pitfall 1: Iniciar sem projeto criado no dashboard Trigger.dev

**O que dá errado:** `npx trigger.dev@latest init` precisa de um projeto já existente no dashboard para selecionar. Se o projeto não existir, o CLI não consegue completar a inicialização.
**Por que acontece:** O CLI autentica e lista projetos existentes — não cria projetos automaticamente.
**Como evitar:** Criar o projeto no dashboard (trigger.dev) ANTES de rodar `init`. O `project ref` gerado pelo dashboard vai para `trigger.config.ts`.
**Warning signs:** CLI trava na etapa "Select a project" sem opções disponíveis.

[CITED: trigger.dev/docs/quick-start]

### Pitfall 2: Deploy falha por falta de `TRIGGER_SECRET_KEY`

**O que dá errado:** O comando `npx trigger.dev@latest deploy` precisa de autenticação. Sem `TRIGGER_SECRET_KEY` no ambiente, o deploy falha silenciosamente ou com erro de autenticação.
**Por que acontece:** A secret key é o que identifica o ambiente (dev/staging/prod) para onde o deploy vai.
**Como evitar:** Antes do primeiro deploy, rodar `npx trigger.dev@latest login` ou definir `TRIGGER_SECRET_KEY` como variável de ambiente local (não no `.env` do R2).
**Warning signs:** Mensagem "Unauthorized" ou "No project found".

[CITED: trigger.dev/docs/quick-start]

### Pitfall 3: R2 bucket sem acesso público — Meta API não consegue buscar o vídeo

**O que dá errado:** Upload para R2 funciona, mas a URL retornada retorna 403 ou 404 quando a Meta API tenta fazer download do vídeo para publicar o Reel.
**Por que acontece:** Por padrão, buckets R2 são privados. O acesso público precisa ser habilitado explicitamente no dashboard.
**Como evitar:** Habilitar "Public Development URL" no dashboard R2 (Settings > Public Development URL > Enable) para dev. Para produção, configurar custom domain no R2.
**Warning signs:** Upload retorna 200, mas `curl <url>` retorna `AccessDenied`.

[CITED: developers.cloudflare.com/r2/buckets/public-buckets/]

### Pitfall 4: Variáveis de ambiente deletadas quebram runs em execução

**O que dá errado:** Deletar uma env var no dashboard Trigger.dev enquanto há tasks em execução causa falha imediata dessas tasks.
**Por que acontece:** "Environment variables are fetched and injected before a run begins. So if you delete one you can cause runs to fail." (docs Trigger.dev)
**Como evitar:** Nunca deletar uma env var enquanto há runs ativos. Para rotacionar secrets, atualizar o valor (não deletar a key).
**Warning signs:** Tasks falham com `process.env.VARIABLE_NAME is undefined` após mudança no dashboard.

[CITED: trigger.dev/docs/deploy-environment-variables]

### Pitfall 5: `region: "auto"` obrigatório para R2

**O que dá errado:** AWS SDK v3 exige o parâmetro `region` mesmo para provedores que não o usam. Omitir causa erro de inicialização do cliente.
**Por que acontece:** O AWS SDK valida a presença do campo region mesmo quando o endpoint é customizado.
**Como evitar:** Sempre passar `region: "auto"` no `S3Client` para R2.
**Warning signs:** Erro `Region is missing` ao instanciar `S3Client`.

[VERIFIED: developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/]

---

## Code Examples

### Task de smoke test completa

```typescript
// trigger/test-task.ts
// Source: trigger.dev/docs/quick-start
import { task } from "@trigger.dev/sdk";

export const smokeTestTask = task({
  id: "smoke-test",
  run: async (payload: { timestamp?: string }) => {
    const ts = payload.timestamp ?? new Date().toISOString();
    console.log(`Smoke test executando na nuvem em: ${ts}`);
    return {
      success: true,
      executedAt: ts,
      environment: process.env.TRIGGER_ENVIRONMENT ?? "unknown",
    };
  },
});
```

### Upload R2 completo com verificação

```typescript
// trigger/test-r2-task.ts
// Source: developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/
import { task } from "@trigger.dev/sdk";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export const testR2Task = task({
  id: "test-r2-upload",
  run: async (payload: { filename: string; content: string }) => {
    const s3 = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      },
    });

    const key = `test/${payload.filename}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME!,
        Key: key,
        Body: Buffer.from(payload.content, "utf-8"),
        ContentType: "text/plain",
      })
    );

    const publicUrl = `https://${process.env.R2_PUBLIC_DOMAIN}/${key}`;
    return { success: true, url: publicUrl };
  },
});
```

### Validação do schema do cliente

```typescript
// src/schemas/client-config.ts
// Source: zod.dev
import { z } from "zod";

export const ClientConfigSchema = z.object({
  clientId: z.string().min(1),
  nicho: z.string().min(1),
  tom: z.enum(["formal", "casual", "inspirador", "humoristico"]),
  idioma: z.enum(["pt-BR", "en-US", "es-ES"]),
  frequencia: z.number().int().min(1).max(7),
  modoAgendamento: z.enum(["manual", "ia-sem-dados", "ia-com-dados"]),
  horariosFixos: z.array(z.string()).optional(),
  instagram: z.object({
    pageId: z.string().min(1),
    accessTokenEnvVar: z.string().min(1),
  }),
});

export type ClientConfig = z.infer<typeof ClientConfigSchema>;
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `@trigger.dev/sdk/v3` import path | `@trigger.dev/sdk` | Trigger.dev v3 GA | O sub-path `/v3` foi usado durante beta — não usar mais |
| Trigger.dev v2 `client.defineJob()` | `task()` de `@trigger.dev/sdk` | v3 release | API completamente diferente — não misturar v2 e v3 |
| ElevenLabs para TTS | Edge TTS (gratuito) | Decisão do projeto | ElevenLabs free tier proíbe uso comercial — fora de escopo |
| AWS SDK v2 (`aws-sdk`) | `@aws-sdk/client-s3` (v3 modular) | SDK v3 release | v3 é tree-shakeable, modular; v2 está em maintenance mode |

**Deprecated/outdated:**
- `@trigger.dev/sdk/v3`: Sub-path de beta, nunca usar em projetos novos
- `client.defineJob()`: API do Trigger.dev v2, incompatível com v3/v4
- `aws-sdk` (v2): Em maintenance, usar `@aws-sdk/client-s3` modular

---

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | O schema Zod do ClientConfig usa `accessTokenEnvVar` (nome da var) em vez do token diretamente | Architecture Patterns — Pattern 4 | Se o design usar o token diretamente, o schema muda; mas isso comprometeria FUND-04 |
| A2 | O domínio público R2 será configurado via custom domain (não r2.dev subdomain) para produção | Standard Stack / Pitfalls | Se usar r2.dev, há rate limiting; Meta API pode falhar ao buscar vídeos |
| A3 | Node.js 24 (disponível na máquina) é compatível com `@trigger.dev/sdk` v4 | Environment | Trigger.dev exige Node 20 LTS mínimo per STATE.md — Node 24 é superior, deve funcionar |

---

## Open Questions

1. **Custom domain R2 para produção**
   - O que sabemos: r2.dev é apenas para dev e tem rate limiting
   - O que não está claro: Rodrigo tem um domínio Cloudflare disponível para usar como custom domain do R2?
   - Recomendação: Planejar Wave 1 com r2.dev (para validação inicial) e anotar que custom domain é necessário antes de Phase 4 (quando Meta API vai buscar vídeos)

2. **Project ref do Trigger.dev**
   - O que sabemos: `trigger.config.ts` requer o `project ref` gerado pelo dashboard
   - O que não está claro: O projeto já foi criado no dashboard trigger.dev ou precisa ser criado durante a execução do Wave 0?
   - Recomendação: Incluir criação do projeto no dashboard como pré-requisito explícito do Wave 0

---

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | Trigger.dev SDK, TypeScript | ✓ | v24.14.0 | — |
| npm | Instalação de pacotes | ✓ | 11.9.0 | — |
| git | Versionamento | ✓ | 2.53.0 | — |
| Trigger.dev CLI | FUND-02 (deploy) | ✗ (não instalado) | — | Instalar via `npx trigger.dev@latest` ou `npm i -g trigger.dev` |
| Trigger.dev account | FUND-02 (projeto na nuvem) | ? | — | Criar conta em trigger.dev (free tier disponível) |
| Cloudflare account + R2 | FUND-03 | ? | — | Criar conta Cloudflare; R2 free tier: 10 GB/mês |
| R2 API Token | FUND-03 | ? | — | Gerar via Cloudflare dashboard > R2 > Manage API Tokens |

**Missing dependencies with no fallback:**
- Conta Trigger.dev com projeto criado — sem isso, não é possível executar deploy na nuvem (FUND-02)
- Conta Cloudflare com bucket R2 criado — sem isso, não é possível fazer upload (FUND-03)

**Missing dependencies with fallback:**
- Trigger.dev CLI — pode usar `npx trigger.dev@latest` sem instalar globalmente

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | Nenhum instalado — Wave 0 instala |
| Config file | `vitest.config.ts` (recomendado para TypeScript nativo) |
| Quick run command | `npx vitest run` |
| Full suite command | `npx vitest run --coverage` |

**Justificativa do Vitest:** O projeto usa TypeScript puro sem framework frontend. Vitest é TypeScript-native, compatível com Node.js 24, e tem API idêntica ao Jest — zero config para projetos TS. [ASSUMED — Jest seria alternativa válida, mas Vitest requer menos config para TypeScript puro]

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| FUND-01 | ClientConfigSchema valida objeto válido sem erros | unit | `npx vitest run src/schemas/client-config.test.ts` | ❌ Wave 0 |
| FUND-01 | ClientConfigSchema rejeita objeto inválido com erro descritivo | unit | `npx vitest run src/schemas/client-config.test.ts` | ❌ Wave 0 |
| FUND-02 | smokeTestTask pode ser disparada e executa na nuvem | smoke/manual | Deploy + trigger via dashboard | ❌ manual |
| FUND-03 | Arquivo de teste pode ser carregado para R2 e URL retorna 200 | smoke/manual | `curl -I <url>` após upload | ❌ manual |
| FUND-04 | Nenhuma credencial aparece em código ou arquivos versionados | lint/audit | `git log --all -p | grep -E "(AKIA|secret|password)"` | ❌ Wave 0 script |

**Nota sobre FUND-02 e FUND-03:** São smoke tests que requerem infraestrutura real (Trigger.dev cloud, Cloudflare R2) — não são automatizáveis como unit tests. Precisam ser verificados manualmente após deploy.

### Sampling Rate

- **Por task commit:** `npx vitest run` (unit tests do schema)
- **Por wave merge:** `npx vitest run --coverage`
- **Phase gate:** Unit tests verdes + smoke tests FUND-02/FUND-03 verificados manualmente antes de `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `src/schemas/client-config.test.ts` — cobre FUND-01 (schema valida e rejeita corretamente)
- [ ] `vitest.config.ts` — configuração base do Vitest
- [ ] `package.json` com scripts: `"test": "vitest run"`, `"test:watch": "vitest"`
- [ ] Framework install: `npm install --save-dev vitest`

---

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | não (sem auth de usuário nesta fase) | — |
| V3 Session Management | não | — |
| V4 Access Control | sim (acesso ao R2 e Trigger.dev) | API tokens via env vars, nunca em código |
| V5 Input Validation | sim (parse do config do cliente) | zod `.parse()` / `.safeParse()` |
| V6 Cryptography | não (sem criptografia nesta fase) | — |

### Known Threat Patterns para este stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Credenciais R2 hardcoded no código | Information Disclosure | `process.env.R2_ACCESS_KEY_ID` — nunca literal no código |
| Secret key Trigger.dev em `.env` versionado | Information Disclosure | `.gitignore` explícito para `.env`; usar dashboard Trigger.dev para todas as vars de produção |
| Payload de task contendo token Instagram | Information Disclosure | Token Instagram deve vir de `process.env` dentro da task — nunca no payload |
| Config JSON de cliente com credenciais em texto plano | Tampering / Disclosure | `accessTokenEnvVar` no schema (armazena o NOME da var, não o valor) — padrão do Pattern 4 |

---

## Sources

### Primary (HIGH confidence)
- [npm registry — @trigger.dev/sdk] — versão 4.4.3, publicado 2026-04-03, peer deps verificados
- [npm registry — @aws-sdk/client-s3] — versão 3.1028.0 verificada
- [npm registry — zod] — versão 4.3.6 verificada
- [npm registry — typescript] — versão 6.0.2 verificada
- [developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/] — código TypeScript do S3Client com endpoint R2 verificado
- [trigger.dev/docs/v3/trigger-config] — estrutura completa do trigger.config.ts verificada
- [trigger.dev/docs/deploy-environment-variables] — gestão de env vars em produção verificada

### Secondary (MEDIUM confidence)
- [trigger.dev/docs/quick-start] — fluxo init/dev/deploy verificado via WebFetch
- [trigger.dev/docs/how-it-works] — deploy cloud e prod sem máquina local verificado
- [developers.cloudflare.com/r2/buckets/public-buckets/] — public bucket setup verificado
- [zod.dev/api] — padrões z.object() e z.infer<> verificados via WebSearch + docs

### Tertiary (LOW confidence)
- Recomendação do Vitest como test framework — baseada em conhecimento de treinamento, não verificado nesta sessão

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — todas as versões verificadas via npm registry em 2026-04-10
- Architecture: HIGH — padrões verificados via documentação oficial Cloudflare e Trigger.dev
- Pitfalls: HIGH — todos citados a partir de documentação oficial (não apenas experiência)
- Test framework: MEDIUM — Vitest recomendado mas não verificado como "padrão" para projetos Trigger.dev

**Research date:** 2026-04-10
**Valid until:** 2026-05-10 (stack estável; Trigger.dev atualiza frequentemente — verificar se versão mudou antes de instalar)
