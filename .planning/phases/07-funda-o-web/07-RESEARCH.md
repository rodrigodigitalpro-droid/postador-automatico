# Phase 07: Fundação Web — Research

**Researched:** 2026-04-15
**Domain:** Next.js 15 App Router, Neon Postgres, Drizzle ORM, Tailwind v4, shadcn/ui
**Confidence:** HIGH

---

## Sumário

O objetivo desta fase é adicionar um dashboard SaaS em cima do motor Trigger.dev existente, sem criar um novo repositório. A stack escolhida (Next.js 15, Neon Postgres, Drizzle ORM, Tailwind v4, shadcn/ui) é bem documentada e possui integração verificada entre todos os componentes.

O principal ponto de atenção é a **coexistência com o projeto Trigger.dev existente**: o `tsconfig.json` atual usa `module: "Node16"` e `moduleResolution: "Node16"`, que conflitam diretamente com o que o Next.js 15 exige. O plano correto é criar um `tsconfig.dashboard.json` separado para o código Next.js, enquanto o `tsconfig.json` raiz permanece para o motor Trigger.dev.

O **TypeScript 6** (já instalado como `^6.0.2`) é compatível com Next.js 15 — o Next.js apenas exige TypeScript ≥ 4.5, e o TS6 não introduz breaking changes relevantes aqui.

**Recomendação principal:** Instalar o Next.js na raiz do projeto existente, colocar todo o código do dashboard em `dashboard/` (ou `src/app/`), e usar dois tsconfigs. O motor Trigger.dev continua inalterado em `trigger/` e `src/`.

---

## Mapa de Responsabilidade Arquitetural

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Renderização de páginas | Frontend Server (Next.js SSR) | — | App Router renderiza Server Components no servidor |
| Autenticação/sessão | API / Backend (Route Handlers) | Frontend Server | Better Auth roda em Route Handlers do Next.js |
| Acesso ao banco de dados | API / Backend | — | Drizzle nunca acessa banco direto do cliente |
| Light/dark mode | Browser / Client | Frontend Server | CSS variables + `next-themes` com `suppressHydrationWarning` |
| Variáveis de ambiente seguras | Frontend Server | — | Sem `NEXT_PUBLIC_` para segredos; somente server-side |
| Pipeline de publicação (Trigger.dev) | API / Backend (separado) | — | Motor existente; o dashboard apenas dispara jobs via API |

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DASH-01 | Next.js 15 com App Router configurado | Verificado via Context7 + npm registry |
| DASH-02 | Neon Postgres + Drizzle ORM conectados | Verificado via Context7 (drizzle-orm-docs) |
| DASH-03 | Tailwind v4 + shadcn/ui com light/dark mode | Verificado via Context7 (shadcn/ui docs) |
</phase_requirements>

---

## Stack Padrão

### Core

| Library | Version | Purpose | Por que usar |
|---------|---------|---------|--------------|
| next | 15.3.1 | Framework React fullstack | App Router, Server Components, Route Handlers — deploy trivial na Vercel |
| react | 19.x | UI runtime | Peer dep do Next.js 15 |
| react-dom | 19.x | DOM renderer | Peer dep do Next.js 15 |
| drizzle-orm | 0.45.2 | ORM TypeScript-first | Type-safe, suporte nativo a Neon HTTP, schema-as-code |
| drizzle-kit | 0.31.10 | CLI migrations | `drizzle-kit push` para dev, `migrate` para prod |
| @neondatabase/serverless | 1.1.0 | Driver Neon | Driver HTTP/WebSocket otimizado para serverless |
| tailwindcss | 4.2.2 | CSS utility-first | v4 tem suporte nativo no Next.js 15 via PostCSS |
| next-themes | ^0.4 | Light/dark mode | Integração oficial recomendada pelo shadcn/ui |

### Supporting

| Library | Version | Purpose | Quando usar |
|---------|---------|---------|-------------|
| @shadcn/ui (CLI) | 2.9.0+ | Gerador de componentes | `npx shadcn@latest` — não é uma dependência npm, é um CLI |
| lucide-react | latest | Ícones | Peer dep do shadcn/ui |
| class-variance-authority | latest | Variantes de componentes | Usado internamente pelo shadcn/ui |
| clsx + tailwind-merge | latest | Utility `cn()` | Padrão do shadcn/ui para merge de classes |

> [VERIFIED: npm registry] — versões conferidas em 2026-04-15

### Alternativas Consideradas

| Em vez de | Poderia usar | Tradeoff |
|-----------|-------------|---------|
| `drizzle-orm/neon-http` | `postgres` (node-postgres) | `neon-http` não precisa de WebSocket — funciona em edge/serverless sem configuração extra |
| next-themes | Implementação manual CSS | next-themes evita flash de tema errado (FOUC) com `suppressHydrationWarning` |
| shadcn/ui | Radix UI diretamente | shadcn/ui adiciona estilos e `cn()` helper; Radix é headless puro |

### Instalação

```bash
# 1. Instalar Next.js e React 19
npm install next@15.3.1 react@^19 react-dom@^19

# 2. Instalar Drizzle + driver Neon
npm install drizzle-orm @neondatabase/serverless
npm install -D drizzle-kit

# 3. Instalar Tailwind v4
npm install -D tailwindcss @tailwindcss/postcss postcss

# 4. Instalar next-themes
npm install next-themes

# 5. Inicializar shadcn/ui (após criar o app/globals.css e tsconfig correto)
npx shadcn@latest init
```

---

## Padrões de Arquitetura

### Diagrama do Sistema

```
Navegador
    │
    ▼ HTTP request
Next.js 15 App Router (dashboard/)
    ├── Server Components → lê DB direto via Drizzle (server-only)
    ├── Client Components → UI interativa, next-themes
    └── Route Handlers (app/api/**)
            │
            ├── /api/auth/** → Better Auth (Fase 08)
            ├── /api/jobs/**  → Trigger.dev SDK (disparar pipeline)
            └── Drizzle ORM
                    │
                    ▼ neon-http (HTTPS)
              Neon Postgres (serverless)
```

### Estrutura de Pastas Recomendada

```
postador-automatico/          ← raiz do monorepo
├── trigger/                  ← motor existente (inalterado)
├── src/                      ← utilitários existentes do motor (inalterado)
├── dashboard/                ← TODO: novo código Next.js
│   ├── app/                  ← App Router
│   │   ├── layout.tsx        ← RootLayout com ThemeProvider
│   │   ├── page.tsx          ← homepage → redirect para /dashboard
│   │   ├── (auth)/           ← grupo de rotas (sem segmento na URL)
│   │   │   ├── login/page.tsx
│   │   │   └── register/page.tsx
│   │   ├── (dashboard)/      ← rotas protegidas
│   │   │   ├── layout.tsx    ← sidebar + header
│   │   │   └── dashboard/page.tsx
│   │   └── api/              ← Route Handlers
│   │       └── health/route.ts
│   ├── components/
│   │   ├── ui/               ← componentes shadcn/ui (gerados pelo CLI)
│   │   └── theme-toggle.tsx  ← botão light/dark
│   └── lib/
│       └── db/
│           ├── index.ts      ← instância do Drizzle
│           └── schema.ts     ← schema Drizzle completo
├── drizzle.config.ts         ← na raiz (drizzle-kit lê daqui)
├── next.config.ts            ← na raiz
├── tsconfig.json             ← motor Trigger.dev (Node16 — inalterado)
├── tsconfig.dashboard.json   ← Next.js (bundler mode)
├── package.json              ← único package.json (monorepo simples)
└── .env.local                ← variáveis Next.js (DATABASE_URL etc.)
```

> **Alternativa:** Se preferir manter `app/` na raiz, configure `rootDir` e `include` de forma que os dois tsconfigs não se sobreponham. A pasta `dashboard/` é mais explícita e evita colisões.

### Pattern 1: Drizzle com Neon HTTP (Server-only)

**O que é:** Conexão ao Neon Postgres via HTTP — funciona em Edge Runtime e serverless sem WebSocket.
**Quando usar:** Em qualquer Server Component ou Route Handler — nunca no cliente.

```typescript
// dashboard/lib/db/index.ts
// Source: https://github.com/drizzle-team/drizzle-orm-docs/blob/main/src/content/docs/connect-neon.mdx
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema';

export const db = drizzle(process.env.DATABASE_URL!, { schema });
```

### Pattern 2: Schema Drizzle Inicial (Fase 07)

**O que é:** Tabelas mínimas para a fase 07 — preparadas para receber o Better Auth na Fase 08.
**Quando usar:** Criado agora, extendido na Fase 08 com tabelas de sessão/conta OAuth.

```typescript
// dashboard/lib/db/schema.ts
// Source: https://github.com/better-auth/better-auth (snapshot de schema verificado)
import {
  pgTable,
  text,
  boolean,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';

// --- Tabela de usuários (compatível com Better Auth) ---
export const users = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

// --- Tabela de sessões (Better Auth — Fase 08) ---
export const sessions = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_userId_idx').on(t.userId)],
);

// --- Tabela de contas OAuth (Better Auth — Fase 08) ---
export const accounts = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('account_userId_idx').on(t.userId)],
);

// --- Tabela de verificação (Better Auth — senhas/tokens) ---
export const verifications = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').$onUpdate(() => new Date()),
});

// --- Tipos de inferência TypeScript ---
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
```

> [VERIFIED: Context7 — better-auth/better-auth snapshot de schema pgTable]

### Pattern 3: RootLayout com ThemeProvider

```tsx
// dashboard/app/layout.tsx
// Source: https://github.com/shadcn-ui/ui/blob/main/apps/v4/content/docs/dark-mode/next.mdx
import { ThemeProvider } from 'next-themes';
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Postador Automático',
  description: 'Dashboard SaaS de publicação automática',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
```

### Anti-Patterns a Evitar

- **Usar `drizzle-orm/neon-http` no cliente:** O driver usa `process.env` e fetch server-side — jamais importar em Client Components. Use `'server-only'` no topo do `db/index.ts`.
- **Colocar `DATABASE_URL` como `NEXT_PUBLIC_DATABASE_URL`:** Expõe a string de conexão no bundle do cliente. Manter sem o prefixo.
- **Usar o `tsconfig.json` raiz para o Next.js:** O `module: "Node16"` é incompatível com o bundler do Next.js e causará erros de resolução de imports.
- **Criar `pages/` junto com `app/`:** Rotas duplicadas causam comportamento indefinido. Usar apenas App Router.

---

## Não Construa do Zero

| Problema | Não construa | Use | Por que |
|----------|-------------|-----|---------|
| Light/dark mode sem flash | Toggle manual via localStorage | `next-themes` | Gerencia hidratação, `suppressHydrationWarning`, persistência |
| Componentes UI acessíveis | Componentes Radix manuais | shadcn/ui CLI | Gera código copiável com ARIA correto e estilos Tailwind |
| Conexão DB serverless | `pg` ou `postgres` raw | `drizzle-orm/neon-http` | `pg` abre pool de conexões TCP — problema em serverless/edge |
| Migrations | SQL manual | `drizzle-kit push` (dev) / `drizzle-kit migrate` (prod) | Diff automático, seguro, rollback documentado |

---

## Armadilhas Comuns

### Armadilha 1: Conflito de tsconfig entre Trigger.dev e Next.js

**O que dá errado:** O `tsconfig.json` atual tem `"module": "Node16"` e `"moduleResolution": "Node16"`. O Next.js 15 usa um bundler interno (Webpack/Turbopack) que espera `"module": "ESNext"` e `"moduleResolution": "Bundler"`. Misturar os dois gera erros como `"Cannot use import statement"` ou resoluções de path quebradas.

**Por que acontece:** O Trigger.dev roda como Node.js puro (CJS/ESM Node16); o Next.js usa seu próprio bundler.

**Como evitar:** Criar `tsconfig.dashboard.json` separado. O `next.config.ts` deve apontar para ele (Next.js usa automaticamente o `tsconfig.json` mais próximo do diretório do app — configurar o `rootDir` de cada um garante isolamento).

```json
// tsconfig.dashboard.json — usado pelo Next.js
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": {
      "@/*": ["./dashboard/*"]
    }
  },
  "include": ["next-env.d.ts", ".next/types/**/*.ts", "dashboard/**/*"],
  "exclude": ["node_modules", "trigger", "src", "dist"]
}
```

```json
// tsconfig.json — Trigger.dev (inalterado, apenas atualizar include)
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
    "resolveJsonModule": true
  },
  "include": ["trigger/**/*", "src/**/*"],
  "exclude": ["node_modules", "dist", "dashboard"]
}
```

**Sinais de alerta:** Erros de `TS2307: Cannot find module` ou `TS1259: Module X can only be default-imported` no código do dashboard.

---

### Armadilha 2: `next.config.ts` na raiz sem especificar o diretório do app

**O que dá errado:** Por padrão, o Next.js busca `app/` na raiz. Se o código foi colocado em `dashboard/app/`, o Next.js não encontra as rotas.

**Como evitar:** Configurar `distDir` e `experimental.typedRoutes` no `next.config.ts`:

```typescript
// next.config.ts — na raiz do projeto
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Aponta para o diretório do dashboard
  // Next.js lê 'app/' relativo ao cwd por padrão
  // Com a estrutura dashboard/app/, não é necessário configuração extra
  // se você rodar: next dev dashboard/
  // OU se mover app/ para dentro de dashboard/ e ajustar o script
  experimental: {
    typedRoutes: true,
  },
};

export default nextConfig;
```

> **Nota importante:** O Next.js 15 aceita um diretório customizado como argumento:
> `next dev dashboard/` faz o framework tratar `dashboard/` como raiz do projeto Next.js,
> lendo `dashboard/app/`, `dashboard/public/` etc. Esta é a abordagem mais limpa.

**Script no package.json:**
```json
{
  "scripts": {
    "dev:dashboard": "next dev dashboard/",
    "build:dashboard": "next build dashboard/",
    "start:dashboard": "next start dashboard/",
    "dev": "npx trigger.dev@latest dev"
  }
}
```

---

### Armadilha 3: Flash de tema errado (FOUC) no dark mode

**O que dá errado:** O componente renderiza no servidor com tema "light", o cliente hidrata com "dark" — causa flash branco.

**Como evitar:** `suppressHydrationWarning` na tag `<html>` + `disableTransitionOnChange` no ThemeProvider (já mostrado no Pattern 3 acima). [VERIFIED: Context7 — shadcn/ui dark mode docs]

---

### Armadilha 4: `drizzle-kit push` apaga dados em produção

**O que dá errado:** `drizzle-kit push` sincroniza o schema diretamente — pode dropar colunas sem aviso em produção.

**Como evitar:** Usar `push` apenas em desenvolvimento com banco de dados de dev. Para staging/produção, gerar migrations com `drizzle-kit generate` e aplicar com `drizzle-kit migrate`.

---

### Armadilha 5: TypeScript 6 + `zod v4` no mesmo projeto

**O que é:** O projeto já tem `zod@^4.3.6`. O Better Auth exige `zod: "^3.0.0 || ^4.0.0"` — compatível. O Next.js não depende do Zod diretamente. Nenhum conflito real aqui.

**Sinais de alerta:** Se alguma dependência interna do Next.js ou shadcn/ui instalar `zod@3` separado, pode haver dois runtimes Zod no bundle — verificar com `npm ls zod`.

---

## Configurações Críticas

### `drizzle.config.ts` (raiz do projeto)

```typescript
// drizzle.config.ts
// Source: https://github.com/drizzle-team/drizzle-orm-docs/blob/main/src/content/docs/drizzle-kit-push.mdx
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './dashboard/lib/db/schema.ts',
  out: './drizzle',   // pasta onde ficam os arquivos de migration
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
```

### `next.config.ts`

```typescript
// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  experimental: {
    typedRoutes: true,
    typedEnv: true, // IntelliSense para variáveis de ambiente
  },
};

export default nextConfig;
```

### `postcss.config.mjs` (Tailwind v4)

```javascript
// postcss.config.mjs
// Tailwind v4 usa @tailwindcss/postcss (não tailwindcss diretamente)
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};
export default config;
```

### `dashboard/app/globals.css` (Tailwind v4 + CSS variables para shadcn/ui)

```css
/* dashboard/app/globals.css */
@import "tailwindcss";

:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  /* shadcn/ui vai sobrescrever essas variáveis via CLI init */
}

.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
}

body {
  background-color: var(--background);
  color: var(--foreground);
}
```

> **Nota:** O `npx shadcn@latest init` vai sobrescrever o `globals.css` com as variáveis completas do tema. Deixar o arquivo mínimo antes de rodar o CLI.

---

## Variáveis de Ambiente

### `.env.local` (Next.js — gitignored)

```bash
# Neon Postgres — obrigatório para Drizzle ORM
# Obtido no painel do Neon: https://console.neon.tech
DATABASE_URL="postgresql://user:password@ep-xxx.us-east-1.aws.neon.tech/neondb?sslmode=require"

# URL base da aplicação — usada para callbacks OAuth (Fase 08)
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

### `.env` existente (Trigger.dev — não alterar)

O arquivo `.env` existente contém as variáveis do motor (Gemini, AWS, Meta API). O Next.js lê `.env.local` primeiro — não há conflito, pois o Next.js ignora variáveis sem `NEXT_PUBLIC_` no bundle do cliente.

> **Importante:** O Next.js não carrega `.env` automaticamente quando rodado via `next dev dashboard/` — ele carrega `.env.local`, `.env.development` e `.env`. Garantir que o `DATABASE_URL` esteja em `.env.local` e NÃO em `.env` (para não vazar para o Trigger.dev em CI).

### Variáveis necessárias por fase

| Variável | Fase | Onde usar | Exposta ao cliente? |
|----------|------|-----------|---------------------|
| `DATABASE_URL` | 07 | Drizzle (server only) | Não |
| `NEXT_PUBLIC_APP_URL` | 07 | Links absolutos, OAuth redirect | Sim |
| `BETTER_AUTH_SECRET` | 08 | Better Auth | Não |
| `GOOGLE_CLIENT_ID` | 08 | OAuth Google | Não |
| `GOOGLE_CLIENT_SECRET` | 08 | OAuth Google | Não |
| `STRIPE_SECRET_KEY` | 11 | Stripe server | Não |
| `STRIPE_WEBHOOK_SECRET` | 11 | Validar webhooks | Não |
| `RESEND_API_KEY` | 12 | Emails transacionais | Não |

---

## Análise de Conflitos com o Projeto Existente

| Item | Estado atual | Impacto ao adicionar Next.js | Solução |
|------|-------------|--------------------------|---------|
| `typescript@^6.0.2` | Instalado | Compatível com Next.js 15 (exige ≥ 4.5) | Nenhuma ação |
| `zod@^4.3.6` | Instalado | Compatível com Better Auth + Next.js | Nenhuma ação |
| `tsconfig.json` (`Node16`) | Ativo para trigger/ | **Incompatível** com bundler Next.js | Criar `tsconfig.dashboard.json` separado |
| `vitest@^3` | Instalado | Vitest não conflita com Next.js | Nenhuma ação |
| `@trigger.dev/sdk` | `peerDeps: react^18||^19` | Não usa React | Nenhuma ação |
| Scripts `dev` / `deploy` | Para Trigger.dev | Next.js precisa de scripts próprios | Adicionar `dev:dashboard`, `build:dashboard` |
| Sem `react` no projeto | Ausente | Next.js instala React 19 | `npm install react react-dom` |
| `@google/generative-ai` | Instalado | Sem conflito | Nenhuma ação |

> [VERIFIED: npm registry] — análise de peerDependencies verificada via `npm view` em 2026-04-15

---

## Auditoria de Disponibilidade do Ambiente

| Dependência | Requerida por | Disponível | Versão | Fallback |
|-------------|--------------|-----------|--------|----------|
| Node.js | Next.js 15 (exige ≥ 18.18) | Sim | v24.14.0 | — |
| npm | Instalação de pacotes | Sim | 11.9.0 | — |
| Conta Neon Postgres | DATABASE_URL | A criar | — | DB local via Docker (opcional) |
| Conta Vercel | Deploy futuro (Fase 13) | — | — | Deploy postergado para Fase 13 |

**Dependências com ação necessária antes da execução:**
- Criar conta gratuita em [console.neon.tech](https://console.neon.tech) e obter `DATABASE_URL`

---

## Estado da Arte

| Abordagem antiga | Abordagem atual | Quando mudou | Impacto |
|-----------------|-----------------|--------------|---------|
| `tailwind.config.js` + `@tailwind` directives | `@import "tailwindcss"` + `@tailwindcss/postcss` | Tailwind v4 (2025) | Sem arquivo de configuração JS obrigatório |
| `create-next-app` em repo novo | Instalar `next` em monorepo existente | Next.js 13+ | Possível via `next dev <dir>` |
| `drizzle-kit push` para tudo | `push` em dev, `migrate` em prod | drizzle-kit 0.20+ | Segurança de dados em produção |
| `next/link` com `<a>` filho | `next/link` sem `<a>` filho | Next.js 13 | Quebra de componentes legados |

**Depreciado/desatualizado:**
- `pages/` router: ainda funciona mas não recomendado para projetos novos — usar App Router
- `tailwind.config.js` com `content:` array: substituído por `@import "tailwindcss"` no v4

---

## Log de Suposições

| # | Afirmação | Seção | Risco se errada |
|---|-----------|-------|-----------------|
| A1 | TypeScript 6 não tem breaking changes relevantes para Next.js 15 | Conflitos | Baixo — TS6 é retrocompatível com código TS5 |
| A2 | `next dev dashboard/` aceita subdiretório como root no Next.js 15.x | Estrutura | Médio — se não funcionar, mover `app/` para a raiz e usar `src/` como separador |
| A3 | O Neon free tier suporta as conexões HTTP necessárias para desenvolvimento | Env | Baixo — Neon free tier permite múltiplos projetos e branches |

---

## Perguntas em Aberto

1. **Localização de `app/` — raiz vs. `dashboard/`**
   - O que sabemos: Next.js aceita `next dev <dir>` para apontar para subdiretório
   - O que não está claro: Se `tsconfig.dashboard.json` é reconhecido automaticamente quando se roda `next dev dashboard/` ou se precisa de flag `--tsconfig`
   - Recomendação: Testar durante o Wave 0 com um `app/page.tsx` mínimo; se houver problema, usar a flag `--tsconfig tsconfig.dashboard.json` no script

2. **Conflito de `.env` entre Trigger.dev e Next.js**
   - O que sabemos: Next.js carrega `.env.local` > `.env.development` > `.env`
   - O que não está claro: Se o Trigger.dev em desenvolvimento carrega `.env.local` e pode ver o `DATABASE_URL`
   - Recomendação: Usar `.env.local` exclusivamente para variáveis do dashboard; verificar que o Trigger.dev não as acessa

---

## Arquitetura de Validação

### Framework de Teste

| Propriedade | Valor |
|-------------|-------|
| Framework | Vitest 3.x (já instalado) |
| Config file | `vitest.config.ts` (existente na raiz) |
| Comando rápido | `npm test -- --run dashboard/` |
| Suite completa | `npm test` |

> Para testes de integração do Next.js (Server Components, Route Handlers), usar `@playwright/test` ou `msw` + `vitest` — fora do escopo da Fase 07.

### Mapa Requisitos → Testes

| Req ID | Comportamento | Tipo de Teste | Comando | Arquivo existe? |
|--------|--------------|---------------|---------|----------------|
| DASH-01 | `npm run dev:dashboard` sobe sem erros | Smoke manual | `curl http://localhost:3000/` | Wave 0 |
| DASH-02 | Drizzle conecta ao Neon e `drizzle-kit push` funciona | Smoke manual | `npx drizzle-kit push` | Wave 0 |
| DASH-03 | Toggle de light/dark mode alterna visualmente | Smoke manual | Inspeção visual no navegador | Wave 0 |

### Lacunas do Wave 0

- [ ] `dashboard/app/page.tsx` — página inicial mínima
- [ ] `dashboard/app/layout.tsx` — RootLayout com ThemeProvider
- [ ] `dashboard/lib/db/index.ts` — instância do Drizzle
- [ ] `dashboard/lib/db/schema.ts` — schema inicial
- [ ] `drizzle.config.ts` — configuração do drizzle-kit
- [ ] `tsconfig.dashboard.json` — TypeScript para Next.js
- [ ] `.env.local` — `DATABASE_URL` do Neon
- [ ] `postcss.config.mjs` — Tailwind v4

---

## Fontes

### Primárias (confiança ALTA)

- Context7 `/websites/nextjs` — estrutura de projeto App Router, tsconfig, env vars
- Context7 `/drizzle-team/drizzle-orm-docs` — conexão Neon HTTP, drizzle.config.ts, migrations
- Context7 `/shadcn-ui/ui` — instalação, dark mode com next-themes, CLI init
- Context7 `/better-auth/better-auth` — schema de tabelas pgTable (users, sessions, accounts)
- npm registry (`npm view`) — versões verificadas de todos os pacotes em 2026-04-15

### Secundárias (confiança MÉDIA)

- `npm view next peerDependencies` — análise de conflitos React/TypeScript
- `npm view @trigger.dev/sdk peerDependencies` — verificação de compatibilidade
- `npm view better-auth peerDependencies` — compatibilidade com drizzle-orm, next, zod

---

## Metadata

**Breakdown de confiança:**
- Stack padrão: ALTA — versões verificadas via npm registry em 2026-04-15
- Arquitetura: ALTA — padrões verificados via Context7 (docs oficiais Next.js, Drizzle, shadcn/ui)
- Armadilhas: ALTA — baseadas em análise de peerDependencies e tsconfig incompatibilities verificadas
- Schema Better Auth: ALTA — extraído de snapshots de testes do próprio repositório better-auth

**Data da pesquisa:** 2026-04-15
**Válido até:** 2026-05-15 (stack estável; verificar se `next` lança v15.4+ antes de planejar)
