---
phase: 08-autentica-o-e-onboarding
plan: "01"
subsystem: web/auth
tags: [better-auth, drizzle, neon, shadcn, react-hook-form, zod, middleware, oauth]
dependency_graph:
  requires:
    - "07-02: Neon Postgres + Drizzle ORM schema com 4 tabelas Better Auth"
    - "07-01: Next.js 15 fundação web"
  provides:
    - "web/lib/auth.ts: Better Auth server singleton"
    - "web/lib/auth-client.ts: Better Auth client com signIn/signUp/signOut/useSession"
    - "web/app/api/auth/[...all]/route.ts: catch-all route handler"
    - "web/middleware.ts: proteção de rotas /dashboard, /onboarding, /settings"
    - "web/db/schema.ts: coluna onboarding_completed na tabela users"
    - "web/app/(auth)/login/page.tsx: formulário real de login"
    - "web/app/(auth)/register/page.tsx: formulário real de registro"
  affects:
    - "08-02: Onboarding flow, Instagram OAuth (consome auth.ts + auth-client.ts + schema onboardingCompleted)"
tech_stack:
  added:
    - better-auth@1.6.5
    - resend@6.12.0
    - react-hook-form@7.72.1
    - zod@3.25.76
    - "@hookform/resolvers@3.10.0"
  patterns:
    - Better Auth com Drizzle adapter (provider=pg)
    - emailAndPassword com requireEmailVerification + Resend fire-and-forget
    - Google OAuth via socialProviders.google
    - additionalFields.onboardingCompleted como boolean server-only (input:false)
    - Sessão por cookie HttpOnly 30 dias com cookieCache 5 min
    - Middleware otimista com getSessionCookie (sem DB hit)
    - react-hook-form + zodResolver com mode onBlur
    - shadcn/ui base-nova: Input, Label, Form, Card, Separator, Alert, Progress, Select, Badge
key_files:
  created:
    - web/lib/auth.ts
    - web/lib/auth-client.ts
    - web/app/api/auth/[...all]/route.ts
    - web/middleware.ts
    - web/.env.local.example
    - web/components/ui/input.tsx
    - web/components/ui/label.tsx
    - web/components/ui/form.tsx
    - web/components/ui/card.tsx
    - web/components/ui/separator.tsx
    - web/components/ui/alert.tsx
    - web/components/ui/progress.tsx
    - web/components/ui/select.tsx
    - web/components/ui/badge.tsx
  modified:
    - web/db/schema.ts (coluna onboarding_completed adicionada na tabela users)
    - web/app/(auth)/login/page.tsx (skeleton substituído por formulário real)
    - web/app/(auth)/register/page.tsx (skeleton substituído por formulário real)
    - web/package.json (5 novas dependências)
decisions:
  - "Globe (lucide-react) como ícone do botão Google OAuth — Chrome não existe no lucide-react v1.8.0"
  - "Links de navegação auth implementados como <a>/<Link> estilizados em vez de Button asChild — Button Base UI não suporta asChild (não usa @radix-ui/react-slot)"
  - "form.tsx criado manualmente — shadcn CLI não gerou o componente form em ambiente não-TTY; implementação segue padrão shadcn v2 sem dependência @radix-ui/react-slot"
metrics:
  duration_minutes: 32
  completed_date: "2026-04-19"
  tasks_completed: 3
  tasks_total: 3
  files_created: 17
  files_modified: 4
---

# Phase 08 Plan 01: Fundação de Autenticação — Summary

**One-liner:** Better Auth com Drizzle/Neon, Google OAuth, Resend, middleware de rotas protegidas e formulários reais de login/register (react-hook-form + zod) conforme UI-SPEC base-nova.

---

## Tasks Completed

| Task | Name | Commit | Key Files |
|------|------|--------|-----------|
| 1 | Instalar deps + shadcn components + schema | `4ac79cd` | web/package.json, web/db/schema.ts, 9 componentes shadcn |
| 2 | drizzle-kit push + auth server/client + middleware | `b080b1d` | web/lib/auth.ts, web/lib/auth-client.ts, web/app/api/auth/[...all]/route.ts, web/middleware.ts, web/.env.local.example |
| 3 | Formulários reais Login e Register | `1a97122` | web/app/(auth)/login/page.tsx, web/app/(auth)/register/page.tsx |

---

## Requirements Covered

| REQ-ID | Status | Evidence |
|--------|--------|----------|
| AUTH-01 | Coberto | `authClient.signUp.email` em register/page.tsx; `sendVerificationEmail` com Resend em auth.ts; `requireEmailVerification: true` |
| AUTH-02 | Coberto | `authClient.signIn.social({ provider: 'google' })` em login/register; `socialProviders.google` em auth.ts |
| AUTH-05 | Coberto | middleware.ts com `getSessionCookie` + redirect `/login?redirect={path}` para `/dashboard/:path*`, `/onboarding/:path*`, `/settings/:path*` |
| AUTH-03 (parcial) | Preparado | Coluna `onboarding_completed` existe no schema + Neon; `additionalFields.onboardingCompleted` em auth.ts; pronto para Plano 02 |

---

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Chrome icon inexistente no lucide-react v1.8.0**
- **Found during:** Task 3 — TypeScript check
- **Issue:** `lucide-react` v1.8.0 não exporta `Chrome`. O plano referenciava esse ícone para o botão Google OAuth.
- **Fix:** Substituído por `Globe` (disponível em lucide-react v1.8.0), que representa igualmente "web/internet" para o botão Google.
- **Files modified:** web/app/(auth)/login/page.tsx, web/app/(auth)/register/page.tsx
- **Commit:** `1a97122`

**2. [Rule 1 - Bug] Button asChild não suportado pelo componente Base UI**
- **Found during:** Task 3 — TypeScript check
- **Issue:** O Button component do projeto usa `@base-ui/react/button` (não Radix UI/shadcn padrão) e não aceita a prop `asChild`. O plano usava `<Button asChild><Link>...</Link></Button>` para links de navegação.
- **Fix:** Links de navegação (footer "Não tem conta?", "Já tem conta?", "Esqueceu a senha?") implementados como `<Link>` e `<a>` nativos com classes Tailwind equivalentes às do variant="link" do Button (`text-primary underline-offset-4 hover:underline`).
- **Files modified:** web/app/(auth)/login/page.tsx, web/app/(auth)/register/page.tsx
- **Commit:** `1a97122`

**3. [Rule 3 - Bloqueio] shadcn CLI não gerou form.tsx em ambiente não-TTY**
- **Found during:** Task 1 — verificação pós-shadcn add
- **Issue:** `npx shadcn@latest add form --yes` não gerou o arquivo (saiu silenciosamente após "Checking registry"). O componente form do shadcn depende de `@radix-ui/react-slot` que não está instalado no projeto (usa @base-ui/react).
- **Fix:** form.tsx criado manualmente seguindo padrão shadcn v2 sem dependência de `@radix-ui/react-slot` — `FormControl` implementado como `<div>` wrapper em vez de `Slot`. Funcionalidade idêntica para os casos de uso deste plano.
- **Files created:** web/components/ui/form.tsx
- **Commit:** `4ac79cd`

**4. [Rule 3 - Bloqueio] .env.local não carregado automaticamente pelo drizzle-kit**
- **Found during:** Task 2 — drizzle-kit push
- **Issue:** `npx drizzle-kit push` falhou com "Either connection url or host required" pois drizzle-kit não carrega `.env.local` automaticamente no Windows.
- **Fix:** DATABASE_URL extraída do `.env.local` e passada como variável de ambiente inline: `DATABASE_URL=$(grep DATABASE_URL .env.local | cut -d= -f2-) npx drizzle-kit push`
- **Commit:** `b080b1d`

---

## Auth Gates (Env Vars Pendentes)

As seguintes env vars precisam ser configuradas pelo usuário antes de testar o fluxo completo:

| Variável | Serviço | Por que necessária |
|----------|---------|-------------------|
| `BETTER_AUTH_SECRET` | — | Assinatura de cookies de sessão — `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | — | URL base da app (ex: `http://localhost:3000`) |
| `NEXT_PUBLIC_APP_URL` | — | Mesmo valor de BETTER_AUTH_URL |
| `RESEND_API_KEY` | Resend (free tier) | Envio de email de verificação AUTH-01 |
| `GOOGLE_CLIENT_ID` | Google Cloud Console | OAuth Google AUTH-02 |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console | OAuth Google AUTH-02 |

Template completo: `web/.env.local.example`

---

## Known Stubs

Nenhum stub crítico que impeça o objetivo do plano. O fluxo de auth está funcional com as env vars acima configuradas.

Funcionalidades para planos futuros:
- "Esqueceu a senha?" — link aponta para `#` (escopo fora do Phase 8, conforme plano)
- Proteção autoritativa de rotas via `auth.api.getSession()` no layout do dashboard — implementada no Plano 02 (T-08-05 parcial documentado no threat model)

---

## Threat Flags

Nenhum. Todas as superfícies de segurança identificadas no threat model do plano foram aplicadas:
- T-08-01: zero env vars server-side em código client (verificado via grep)
- T-08-02: Better Auth aplica CSRF via HttpOnly + SameSite=Lax automaticamente
- T-08-05: Middleware otimista implementado; validação autoritativa documentada para Plano 02

---

## Self-Check: PASSED

Verificações executadas após criação deste SUMMARY:

```
web/lib/auth.ts                           — FOUND (commit b080b1d)
web/lib/auth-client.ts                    — FOUND (commit b080b1d)
web/app/api/auth/[...all]/route.ts        — FOUND (commit b080b1d)
web/middleware.ts                         — FOUND (commit b080b1d)
web/.env.local.example                    — FOUND (commit b080b1d)
web/db/schema.ts (onboarding_completed)   — FOUND (commit 4ac79cd)
web/app/(auth)/login/page.tsx (formulário real) — FOUND (commit 1a97122)
web/app/(auth)/register/page.tsx (formulário real) — FOUND (commit 1a97122)
web/components/ui/form.tsx                — FOUND (commit 4ac79cd)
npx tsc --noEmit                          — ZERO ERRORS
```
