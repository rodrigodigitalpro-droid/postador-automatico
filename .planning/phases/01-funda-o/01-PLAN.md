---
plan: "01"
phase: 1
title: "Fundação — Setup completo do projeto"
wave: 0
depends_on: []
files_modified:
  - package.json
  - tsconfig.json
  - .gitignore
  - trigger.config.ts
  - vitest.config.ts
  - src/schemas/client-config.ts
  - src/schemas/client-config.test.ts
  - src/r2-client.ts
  - trigger/smoke-test.ts
  - trigger/test-r2-upload.ts
autonomous: true
requirements:
  - FUND-01
  - FUND-02
  - FUND-03
  - FUND-04
---

# Plan 01 — Fundação: Setup completo do projeto

## Goal

Criar a estrutura completa do projeto TypeScript com Trigger.dev v4, cliente R2, schema Zod do cliente e gestão de secrets — tudo pronto para as fases seguintes executarem tasks na nuvem.

## must_haves

- [ ] `npx trigger.dev@latest deploy` completa sem erro após execução deste plano
- [ ] `npx vitest run` passa todos os testes (FUND-01)
- [ ] `uploadToR2()` retorna URL pública com formato `https://<domínio>/<key>` (FUND-03)
- [ ] `ClientConfigSchema.parse()` valida objeto válido sem lançar exceção (FUND-01)
- [ ] Nenhum arquivo com credencial hardcoded em código ou rastreado pelo git (FUND-04)

<threat_model>
## Threat Model (ASVS L1)

| Ameaça | STRIDE | Severidade | Mitigação neste plano |
|--------|--------|------------|----------------------|
| Credenciais R2 hardcoded no código | Information Disclosure | HIGH | Todas as chaves lidas de `process.env.*` — nunca literais no código |
| `.env` com secrets versionado no git | Information Disclosure | HIGH | `.gitignore` explícito inclui `.env`, `.env.*` exceto `.env.example` |
| Token Instagram no payload da task | Information Disclosure | HIGH | Schema usa `accessTokenEnvVar` (nome da var), não o valor do token |
| Secrets no dashboard Trigger.dev deletados durante run | Denial of Service | MEDIUM | Documentado como pitfall no RESEARCH.md — evitar deleção enquanto runs estão ativos |
| `r2.dev` subdomain em produção (rate-limited) | Availability | MEDIUM | Wave 1 usa `R2_PUBLIC_DOMAIN` via env var — trocável sem mudança de código |

**Fora de escopo nesta fase:** autenticação de usuário, controle de acesso por papel, criptografia em repouso.
</threat_model>

---

## Wave 0 — Scaffolding do projeto (sem infraestrutura externa)

> Todas as tasks desta wave podem executar sem conta Trigger.dev ou Cloudflare. São apenas arquivos locais.

---

### Task 01-01 — Inicializar package.json e instalar dependências

<read_first>
- Verificar se package.json já existe: `test -f package.json`
</read_first>

<action>
Criar `package.json` na raiz do projeto com o conteúdo abaixo e instalar todas as dependências:

```json
{
  "name": "postador-automatico",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "dev": "npx trigger.dev@latest dev",
    "deploy": "npx trigger.dev@latest deploy"
  },
  "dependencies": {
    "@trigger.dev/sdk": "^4.4.3",
    "@aws-sdk/client-s3": "^3.1028.0",
    "@aws-sdk/s3-request-presigner": "^3.1028.0",
    "zod": "^4.3.6"
  },
  "devDependencies": {
    "@trigger.dev/build": "^4.4.3",
    "@types/node": "^22.0.0",
    "typescript": "^6.0.2",
    "vitest": "^3.0.0"
  }
}
```

Após criar o arquivo, executar:
```bash
npm install
```
</action>

<acceptance_criteria>
- `package.json` existe na raiz do projeto
- `package.json` contém `"@trigger.dev/sdk": "^4.4.3"` (grep: `"@trigger.dev/sdk"`)
- `package.json` contém `"@aws-sdk/client-s3"` (grep: `"@aws-sdk/client-s3"`)
- `package.json` contém `"zod"` (grep: `"zod"`)
- `package.json` contém script `"test": "vitest run"` (grep: `"test"`)
- `node_modules/` existe após `npm install`
</acceptance_criteria>

---

### Task 01-02 — Criar tsconfig.json

<read_first>
- `package.json` (para confirmar versão TypeScript instalada)
</read_first>

<action>
Criar `tsconfig.json` na raiz:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "lib": ["ES2022"],
    "outDir": "./dist",
    "rootDir": "./",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["trigger/**/*", "src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```
</action>

<acceptance_criteria>
- `tsconfig.json` existe na raiz
- `tsconfig.json` contém `"strict": true` (grep: `"strict": true`)
- `tsconfig.json` contém `"target": "ES2022"` (grep: `"ES2022"`)
- `tsconfig.json` inclui `"trigger/**/*"` e `"src/**/*"` (grep: `trigger`)
</acceptance_criteria>

---

### Task 01-03 — Criar .gitignore

<read_first>
- Verificar se `.gitignore` já existe: `test -f .gitignore`
</read_first>

<action>
Criar `.gitignore` na raiz:

```
# Dependências
node_modules/
dist/

# Secrets — NUNCA versionar
.env
.env.*
!.env.example

# Trigger.dev
.trigger/

# TypeScript
*.tsbuildinfo

# OS
.DS_Store
Thumbs.db
```
</action>

<acceptance_criteria>
- `.gitignore` existe na raiz
- `.gitignore` contém `.env` em linha separada (grep exato: `^\.env$`)
- `.gitignore` contém `node_modules/` (grep: `node_modules`)
- `.gitignore` contém `!.env.example` (grep: `\.env\.example`)
- `git check-ignore .env` retorna `.env` (confirma que o arquivo seria ignorado)
</acceptance_criteria>

---

### Task 01-04 — Criar .env.example

<read_first>
- `.gitignore` (para confirmar que `.env` está ignorado antes de criar `.env.example`)
</read_first>

<action>
Criar `.env.example` na raiz com todas as variáveis necessárias documentadas (sem valores reais):

```bash
# Trigger.dev
# Obter em: https://cloud.trigger.dev → Settings → API Keys
TRIGGER_SECRET_KEY=tr_prod_xxxxxxxxxxxxxxxxxxxx

# Cloudflare R2
# Obter em: Cloudflare Dashboard → R2 → Manage API Tokens
CLOUDFLARE_ACCOUNT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_ACCESS_KEY_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_SECRET_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_BUCKET_NAME=postador-automatico
R2_PUBLIC_DOMAIN=pub.seu-dominio.com

# Instagram (por cliente — uma var por cliente)
# Formato: INSTAGRAM_TOKEN_<CLIENT_ID>
# Exemplo para clientId "rodrigo":
INSTAGRAM_TOKEN_RODRIGO=EAAxxxxxxxx...
```
</action>

<acceptance_criteria>
- `.env.example` existe na raiz
- `.env.example` contém `TRIGGER_SECRET_KEY=` (grep: `TRIGGER_SECRET_KEY`)
- `.env.example` contém `CLOUDFLARE_ACCOUNT_ID=` (grep: `CLOUDFLARE_ACCOUNT_ID`)
- `.env.example` contém `R2_ACCESS_KEY_ID=` (grep: `R2_ACCESS_KEY_ID`)
- `.env.example` contém `R2_PUBLIC_DOMAIN=` (grep: `R2_PUBLIC_DOMAIN`)
- `.env.example` contém `INSTAGRAM_TOKEN_` (grep: `INSTAGRAM_TOKEN_`)
- `git check-ignore .env.example` NÃO retorna `.env.example` (confirma que está rastreado)
</acceptance_criteria>

---

### Task 01-05 — Criar vitest.config.ts

<read_first>
- `package.json` (confirmar que vitest está nas devDependencies)
</read_first>

<action>
Criar `vitest.config.ts` na raiz:

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
    },
  },
});
```
</action>

<acceptance_criteria>
- `vitest.config.ts` existe na raiz
- `vitest.config.ts` contém `environment: "node"` (grep: `environment`)
- `vitest.config.ts` contém `include: ["src/**/*.test.ts"]` (grep: `test.ts`)
- `npx vitest run` executa sem erro de configuração (pode não encontrar testes ainda — isso é ok)
</acceptance_criteria>

---

## Wave 1 — Implementações core

> Tasks desta wave implementam os 4 requisitos. Algumas precisam de credenciais reais para smoke test manual.

---

### Task 01-06 — Implementar ClientConfigSchema (FUND-01)

<read_first>
- `.planning/phases/01-funda-o/01-RESEARCH.md` seção "Pattern 4: Schema Zod"
- `.planning/REQUIREMENTS.md` requisito FUND-01
</read_first>

<action>
Criar diretório `src/schemas/` e o arquivo `src/schemas/client-config.ts`:

```typescript
import { z } from "zod";

export const ClientConfigSchema = z.object({
  // Identidade do cliente
  clientId: z.string().min(1, "clientId é obrigatório"),
  nicho: z.string().min(1, "nicho é obrigatório"),
  tom: z.enum(["formal", "casual", "inspirador", "humoristico"], {
    errorMap: () => ({ message: "tom deve ser: formal | casual | inspirador | humoristico" }),
  }),
  idioma: z.enum(["pt-BR", "en-US", "es-ES"], {
    errorMap: () => ({ message: "idioma deve ser: pt-BR | en-US | es-ES" }),
  }),

  // Publicação
  frequencia: z
    .number()
    .int()
    .min(1, "frequencia mínima: 1 post/semana")
    .max(7, "frequencia máxima: 7 posts/semana"),

  // Agendamento
  modoAgendamento: z.enum(["manual", "ia-sem-dados", "ia-com-dados"], {
    errorMap: () => ({ message: "modoAgendamento deve ser: manual | ia-sem-dados | ia-com-dados" }),
  }),
  // Obrigatório apenas quando modoAgendamento === "manual"
  horariosFixos: z
    .array(
      z.string().regex(/^\d{2}:\d{2}$/, "horário deve estar no formato HH:MM")
    )
    .optional(),

  // Credenciais Instagram
  // IMPORTANTE: armazena o NOME da env var, nunca o token diretamente
  // Exemplo: accessTokenEnvVar = "INSTAGRAM_TOKEN_RODRIGO"
  // Token real: process.env["INSTAGRAM_TOKEN_RODRIGO"]
  instagram: z.object({
    pageId: z.string().min(1, "pageId é obrigatório"),
    accessTokenEnvVar: z
      .string()
      .min(1)
      .regex(
        /^[A-Z_][A-Z0-9_]*$/,
        "accessTokenEnvVar deve ser um nome de variável de ambiente válido (ex: INSTAGRAM_TOKEN_RODRIGO)"
      ),
  }),
});

export type ClientConfig = z.infer<typeof ClientConfigSchema>;
```
</action>

<acceptance_criteria>
- `src/schemas/client-config.ts` existe
- `src/schemas/client-config.ts` contém `export const ClientConfigSchema = z.object(` (grep exato)
- `src/schemas/client-config.ts` contém `export type ClientConfig = z.infer<typeof ClientConfigSchema>` (grep)
- `src/schemas/client-config.ts` contém `accessTokenEnvVar` (grep) — não `accessToken`
- `src/schemas/client-config.ts` NÃO contém `accessToken: z.string()` sem `EnvVar` no nome (grep negativo: confirmar que o campo chama `accessTokenEnvVar`)
- `npx tsc --noEmit` não retorna erros neste arquivo
</acceptance_criteria>

---

### Task 01-07 — Criar testes unitários do ClientConfigSchema (FUND-01)

<read_first>
- `src/schemas/client-config.ts` (para testar os campos exatos definidos)
- `vitest.config.ts` (para confirmar padrão de import)
</read_first>

<action>
Criar `src/schemas/client-config.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { ClientConfigSchema } from "./client-config";

const validConfig = {
  clientId: "rodrigo-felix",
  nicho: "saude-emagrecimento",
  tom: "inspirador" as const,
  idioma: "pt-BR" as const,
  frequencia: 2,
  modoAgendamento: "ia-com-dados" as const,
  instagram: {
    pageId: "123456789",
    accessTokenEnvVar: "INSTAGRAM_TOKEN_RODRIGO",
  },
};

describe("ClientConfigSchema", () => {
  describe("objeto válido", () => {
    it("valida config completo sem erros", () => {
      expect(() => ClientConfigSchema.parse(validConfig)).not.toThrow();
    });

    it("valida config com horariosFixos quando modo manual", () => {
      const config = {
        ...validConfig,
        modoAgendamento: "manual" as const,
        horariosFixos: ["09:00", "18:00"],
      };
      expect(() => ClientConfigSchema.parse(config)).not.toThrow();
    });

    it("valida config sem horariosFixos (campo opcional)", () => {
      const { horariosFixos, ...configSemHorarios } = {
        ...validConfig,
        horariosFixos: undefined,
      };
      expect(() => ClientConfigSchema.parse(configSemHorarios)).not.toThrow();
    });
  });

  describe("rejeita objetos inválidos", () => {
    it("rejeita clientId vazio", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, clientId: "" });
      expect(result.success).toBe(false);
    });

    it("rejeita tom inválido", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, tom: "agressivo" });
      expect(result.success).toBe(false);
    });

    it("rejeita idioma inválido", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, idioma: "fr-FR" });
      expect(result.success).toBe(false);
    });

    it("rejeita frequencia fora do range (0)", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, frequencia: 0 });
      expect(result.success).toBe(false);
    });

    it("rejeita frequencia fora do range (8)", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, frequencia: 8 });
      expect(result.success).toBe(false);
    });

    it("rejeita modoAgendamento inválido", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        modoAgendamento: "automatico",
      });
      expect(result.success).toBe(false);
    });

    it("rejeita accessTokenEnvVar com formato inválido (minúsculas)", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        instagram: { ...validConfig.instagram, accessTokenEnvVar: "instagram_token_rodrigo" },
      });
      expect(result.success).toBe(false);
    });

    it("rejeita horário em formato inválido em horariosFixos", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        modoAgendamento: "manual",
        horariosFixos: ["9:00", "18h00"],
      });
      expect(result.success).toBe(false);
    });
  });

  describe("segurança — FUND-04", () => {
    it("campo accessTokenEnvVar existe (não accessToken)", () => {
      const parsed = ClientConfigSchema.parse(validConfig);
      expect(parsed.instagram).toHaveProperty("accessTokenEnvVar");
      expect(parsed.instagram).not.toHaveProperty("accessToken");
    });
  });
});
```
</action>

<acceptance_criteria>
- `src/schemas/client-config.test.ts` existe
- `npx vitest run` retorna `Tests X passed` sem falhas
- Output do vitest contém `ClientConfigSchema` no nome do describe
- Nenhum teste marcado como `skip` ou `todo`
</acceptance_criteria>

---

### Task 01-08 — Implementar cliente R2 (FUND-03)

<read_first>
- `.planning/phases/01-funda-o/01-RESEARCH.md` seção "Pattern 3: Cliente R2 com AWS SDK v3"
- `.env.example` (para ver as vars de ambiente esperadas)
</read_first>

<action>
Criar `src/r2-client.ts`:

```typescript
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";

/**
 * Cria uma instância do cliente S3 configurada para Cloudflare R2.
 * Todas as credenciais lidas de process.env — nunca hardcoded.
 * region: "auto" é obrigatório para R2 (mesmo não sendo usada).
 */
function createR2Client(): S3Client {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "Variáveis de ambiente R2 não configuradas. Necessário: CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY"
    );
  }

  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

/**
 * Faz upload de um arquivo para o bucket R2 e retorna a URL pública.
 *
 * @param key - Caminho do arquivo no bucket (ex: "media/test.txt")
 * @param body - Conteúdo do arquivo como Buffer
 * @param contentType - MIME type (ex: "image/png", "video/mp4", "text/plain")
 * @returns URL pública do arquivo (usa R2_PUBLIC_DOMAIN do env)
 */
export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  const r2 = createR2Client();
  const bucket = process.env.R2_BUCKET_NAME;
  const publicDomain = process.env.R2_PUBLIC_DOMAIN;

  if (!bucket) throw new Error("R2_BUCKET_NAME não configurado");
  if (!publicDomain) throw new Error("R2_PUBLIC_DOMAIN não configurado");

  await r2.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );

  return `https://${publicDomain}/${key}`;
}
```
</action>

<acceptance_criteria>
- `src/r2-client.ts` existe
- `src/r2-client.ts` contém `region: "auto"` (grep: `region: "auto"`)
- `src/r2-client.ts` contém `process.env.CLOUDFLARE_ACCOUNT_ID` (grep: `CLOUDFLARE_ACCOUNT_ID`)
- `src/r2-client.ts` NÃO contém nenhuma string parecendo credencial hardcoded (grep negativo: sem `AKIA`, sem `r2.dev`)
- `src/r2-client.ts` contém `export async function uploadToR2` (grep)
- `npx tsc --noEmit` não retorna erros neste arquivo
</acceptance_criteria>

---

### Task 01-09 — Criar trigger.config.ts (FUND-02)

<read_first>
- `.planning/phases/01-funda-o/01-RESEARCH.md` seção "Pattern 2: trigger.config.ts mínimo"
- `.planning/ROADMAP.md` seção "Architecture Notes" (para confirmar runtime e stack)
</read_first>

<action>
Criar `trigger.config.ts` na raiz:

```typescript
import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // project ref gerado no dashboard trigger.dev → Settings → Project ref
  // Substituir pelo ref real antes do primeiro deploy
  project: "proj_postador_automatico_SUBSTITUIR",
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

**IMPORTANTE:** O executor deve deixar um comentário `// TODO: substituir project ref pelo valor real do dashboard Trigger.dev` acima do campo `project`. O valor placeholder `proj_postador_automatico_SUBSTITUIR` deve ser visível como placeholder.
</action>

<acceptance_criteria>
- `trigger.config.ts` existe na raiz
- `trigger.config.ts` contém `defineConfig` (grep: `defineConfig`)
- `trigger.config.ts` contém `dirs: ["./trigger"]` (grep: `./trigger`)
- `trigger.config.ts` contém `maxAttempts: 3` (grep: `maxAttempts`)
- `trigger.config.ts` contém `runtime: "node"` (grep: `"node"`)
- `trigger.config.ts` contém comentário `TODO` ou `SUBSTITUIR` indicando que o project ref precisa ser trocado (grep: `SUBSTITUIR`)
- `npx tsc --noEmit` não retorna erros neste arquivo
</acceptance_criteria>

---

### Task 01-10 — Criar smoke test task (FUND-02)

<read_first>
- `.planning/phases/01-funda-o/01-RESEARCH.md` seção "Pattern 1: Definição de Task" e "Task de smoke test completa"
- `trigger.config.ts` (para confirmar que `dirs: ["./trigger"]` está configurado)
</read_first>

<action>
Criar diretório `trigger/` e o arquivo `trigger/smoke-test.ts`:

```typescript
import { task } from "@trigger.dev/sdk";

/**
 * Smoke test task — verifica que o projeto está deployado e rodando na nuvem.
 * Disparar via dashboard Trigger.dev ou CLI: npx trigger.dev@latest trigger smoke-test
 */
export const smokeTestTask = task({
  id: "smoke-test",
  run: async (payload: { message?: string }) => {
    const message = payload.message ?? "Smoke test executado com sucesso";
    const executedAt = new Date().toISOString();

    console.log(`[smoke-test] ${message}`);
    console.log(`[smoke-test] Executando na nuvem em: ${executedAt}`);
    console.log(`[smoke-test] Ambiente: ${process.env.TRIGGER_ENVIRONMENT ?? "desconhecido"}`);

    return {
      success: true,
      message,
      executedAt,
      environment: process.env.TRIGGER_ENVIRONMENT ?? "desconhecido",
    };
  },
});
```
</action>

<acceptance_criteria>
- `trigger/smoke-test.ts` existe
- `trigger/smoke-test.ts` contém `export const smokeTestTask = task({` (grep)
- `trigger/smoke-test.ts` contém `id: "smoke-test"` (grep)
- `trigger/smoke-test.ts` NÃO importa de `@trigger.dev/sdk/v3` (grep negativo: sem `/v3`)
- `npx tsc --noEmit` não retorna erros neste arquivo
</acceptance_criteria>

---

### Task 01-11 — Criar test-r2-upload task (FUND-03)

<read_first>
- `src/r2-client.ts` (para usar `uploadToR2` com a assinatura correta)
- `.planning/phases/01-funda-o/01-RESEARCH.md` seção "Upload R2 completo com verificação"
</read_first>

<action>
Criar `trigger/test-r2-upload.ts`:

```typescript
import { task } from "@trigger.dev/sdk";
import { uploadToR2 } from "../src/r2-client";

/**
 * Task de teste do upload R2.
 * Smoke test: faz upload de um arquivo de texto simples e retorna a URL pública.
 * Verificação manual: curl -I <url_retornada> deve retornar HTTP 200.
 */
export const testR2UploadTask = task({
  id: "test-r2-upload",
  run: async (payload: { filename?: string }) => {
    const filename = payload.filename ?? `test-${Date.now()}.txt`;
    const key = `smoke-tests/${filename}`;
    const content = `Arquivo de teste criado em ${new Date().toISOString()}`;

    console.log(`[test-r2-upload] Fazendo upload: ${key}`);

    const url = await uploadToR2(
      key,
      Buffer.from(content, "utf-8"),
      "text/plain"
    );

    console.log(`[test-r2-upload] Upload concluído: ${url}`);
    console.log(`[test-r2-upload] Verificar com: curl -I ${url}`);

    return {
      success: true,
      key,
      url,
      message: `Verificar manualmente: curl -I ${url}`,
    };
  },
});
```
</action>

<acceptance_criteria>
- `trigger/test-r2-upload.ts` existe
- `trigger/test-r2-upload.ts` contém `import { uploadToR2 } from "../src/r2-client"` (grep)
- `trigger/test-r2-upload.ts` contém `id: "test-r2-upload"` (grep)
- `npx tsc --noEmit` não retorna erros neste arquivo
</acceptance_criteria>

---

## Wave 2 — Verificação final e commit

### Task 01-12 — Executar suite de testes e verificar TypeScript

<read_first>
- Todos os arquivos criados nas tasks anteriores (verificação de existência)
</read_first>

<action>
Executar os seguintes comandos em sequência e confirmar que todos passam:

```bash
# 1. TypeScript sem erros
npx tsc --noEmit

# 2. Testes unitários
npx vitest run

# 3. Confirmar que .env não está rastreado pelo git
git check-ignore .env

# 4. Confirmar que nenhuma credencial está hardcoded
git grep -r "AKIA\|r2\.dev\|accessToken:" --include="*.ts" src/ trigger/ || echo "Nenhuma credencial hardcoded encontrada"
```
</action>

<acceptance_criteria>
- `npx tsc --noEmit` retorna exit code 0 (sem erros TypeScript)
- `npx vitest run` retorna `Tests X passed` (todos verdes)
- `git check-ignore .env` retorna `.env` (arquivo seria ignorado)
- Busca por credenciais hardcoded não retorna resultados em `src/` e `trigger/`
</acceptance_criteria>

---

## Verificação da fase (smoke tests manuais)

Os seguintes passos precisam de infraestrutura real e devem ser feitos manualmente após concluir as tasks acima:

### Pré-requisitos (antes dos smoke tests)
1. Criar conta em [trigger.dev](https://trigger.dev) → criar projeto → copiar project ref para `trigger.config.ts`
2. Criar conta Cloudflare → criar bucket R2 `postador-automatico` → habilitar acesso público → gerar API token R2
3. Criar arquivo `.env` local com as vars do `.env.example` preenchidas
4. Registrar secrets no dashboard Trigger.dev (Environment Variables) com os mesmos nomes do `.env.example`

### Smoke test FUND-02 — Task na nuvem
```bash
npx trigger.dev@latest deploy
npx trigger.dev@latest trigger smoke-test --payload '{"message": "Teste de produção"}'
# → Verificar no dashboard que a task executou com status "Completed"
```

### Smoke test FUND-03 — Upload R2
```bash
npx trigger.dev@latest trigger test-r2-upload --payload '{"filename": "smoke-test.txt"}'
# → Copiar URL retornada e verificar:
curl -I <url_retornada>
# → Deve retornar HTTP/2 200
```

---

## Estrutura final esperada

```
postador-automatico/
├── trigger/
│   ├── smoke-test.ts
│   └── test-r2-upload.ts
├── src/
│   └── schemas/
│       ├── client-config.ts
│       └── client-config.test.ts
├── r2-client.ts  ← em src/
├── trigger.config.ts
├── tsconfig.json
├── vitest.config.ts
├── package.json
├── .gitignore
└── .env.example
```
