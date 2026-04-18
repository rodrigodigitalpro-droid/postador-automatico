---
phase: 07-funda-o-web
plan: 02
subsystem: database
tags: [drizzle, neon, postgres, orm, schema]

requires:
  - phase: 07-01
    provides: Next.js 15 com tsconfig paths @/* configurados
provides:
  - Drizzle ORM conectado ao Neon Postgres via neon-http driver
  - Schema com 6 tabelas criadas no banco (user, session, account, verification, social_accounts, publications)
  - Tipos TypeScript inferidos exportados (User, Session, SocialAccount, Publication, etc.)
  - /api/health confirma conexão com query real (SELECT 1)
affects: [08-autenticacao, 09-fila-conteudo, 10-calendario, 12-historico]

tech-stack:
  added: [drizzle-orm, @neondatabase/serverless, drizzle-kit]
  patterns: [neon-http driver para serverless, schema-first com tipos inferidos, drizzle-kit push para dev]

key-files:
  created:
    - web/db/schema.ts
    - web/lib/db.ts
    - web/drizzle.config.ts
  modified:
    - web/app/api/health/route.ts

key-decisions:
  - "text('id') como PK em todas as tabelas (não uuid) — compatibilidade com Better Auth que gera IDs como strings"
  - "neon-http driver (não neon-ws) — adequado para serverless/edge, sem WebSocket"
  - "drizzle-kit push para desenvolvimento, migrate com migrations versionadas para produção"
  - "DATABASE_URL não usa prefixo NEXT_PUBLIC_ — variável server-only"

patterns-established:
  - "Schema em web/db/schema.ts, instância db em web/lib/db.ts — separação clara"
  - "Tipos inferidos exportados do schema: $inferSelect / $inferInsert"
  - "drizzle-kit push requer DATABASE_URL na env (não carrega .env.local automaticamente)"

requirements-completed: [DASH-02]

duration: ~10min
completed: 2026-04-18
---

# Phase 07-02: Neon Postgres + Drizzle ORM Summary

**Drizzle ORM conectado ao Neon Postgres com 6 tabelas criadas e /api/health confirmando conexão real**

## Performance

- **Duration:** ~10 min
- **Completed:** 2026-04-18
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments
- Schema completo com 4 tabelas Better Auth + 2 tabelas de domínio criadas no Neon
- Drizzle client funcional com neon-http driver
- `/api/health` retorna `{"status":"ok","database":"connected",...}`
- `next build` passa sem erros com db client integrado

## Files Created/Modified
- `web/db/schema.ts` - 6 tabelas com tipos inferidos
- `web/lib/db.ts` - instância Drizzle com neon-http driver
- `web/drizzle.config.ts` - config drizzle-kit
- `web/app/api/health/route.ts` - healthcheck com SELECT 1 real

## Decisions Made
- `text('id')` como PK (não uuid) para compatibilidade com Better Auth
- neon-http driver em vez de neon-ws: mais simples, sem WebSocket, adequado para Next.js serverless
- drizzle-kit push não lê `.env.local` — DATABASE_URL deve ser passada via env explicitamente em dev

## Deviations from Plan
Nenhuma — plano executado conforme especificado.

## Issues Encountered
- drizzle-kit push não carrega `.env.local` automaticamente — resolvido passando DATABASE_URL via variável de ambiente no comando

## Next Phase Readiness
- Fundação completa: Next.js 15 + Neon Postgres + Drizzle ORM
- Fase 07 encerrada — pronto para Fase 08 (Autenticação com Better Auth)
- Tabelas user, session, account, verification já criadas e aguardando Better Auth

---
*Phase: 07-funda-o-web*
*Completed: 2026-04-18*
