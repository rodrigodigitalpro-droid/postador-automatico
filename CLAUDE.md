# Postador Automático

SaaS de automação de marketing de conteúdo para Instagram: estratégia de marca por IA → geração → curadoria com nota de qualidade → publicação automática em horário de pico → métricas → realimentação → relatório semanal → respostas a comentários no tom da marca.

## Mapa do monorepo

- **Raiz** — motor TypeScript (Trigger.dev SDK 4.4.3): `src/` (módulos puros + testes Vitest), `trigger/` (tasks agendadas), `src/python/` (renderização de imagem com Pillow). Deploy: `npm run deploy` (manual; o hook `predeploy` roda o gate de render Python antes — nunca chamar `npx trigger.dev deploy` direto, pula o gate).
- **`web/`** — dashboard Next.js 15 App Router (Better Auth, Drizzle + Neon Postgres, Stripe), deploy automático na Vercel via push.
- **Schema canônico:** `web/db/schema.ts` · espelho read-only do motor: `src/db/schema.ts` (manter em sincronia; migração via drizzle-kit a partir de `web/`).

## Documentos-guia (ler antes de propor trabalho)

- **`docs/MELHORIAS.md`** — backlog estratégico priorizado (P0–P3, ciclos). Achados novos de auditoria entram LÁ (ver §8 do próprio doc); nunca criar documento paralelo de melhorias.
- **`.planning/ROADMAP.md`** — camada de execução (GSD): cada item do backlog vira fase aqui.
- **`web/DEPLOY.md`** — runbook de deploy do web na Vercel.

## Regras do repositório

- Testes do motor: `npm test` na raiz (Vitest) + `npm run test:render` (gate Python do carrossel tipográfico M-179; roda no CI e automático antes de `npm run deploy`). Web: `npm run build` em `web/` antes de push (Vercel deploya o que chegar).
- Comandos da Meta Graph API usam a versão única exportada em `src/publish/meta-api-version.ts`.
- **Nunca** commitar valores de segredos nem escrevê-los em docs — apenas NOMES de env vars (`.env.example` e `web/.env.local.example` são o inventário).
- Idioma do produto e dos docs: português do Brasil.
