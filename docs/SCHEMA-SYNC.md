# Sincronia de schema (AUD-F5)

Existem TRÊS representações do mesmo schema. Elas saem de sincronia em silêncio
se editadas à mão sem processo — o que **já causou incidente em produção**
(coluna adicionada ao schema antes do `ALTER` quebrou `SELECT *` no banco,
na época ainda Neon).

## As três camadas

1. **Canônico** — `web/db/schema.ts`. Única fonte de verdade (Drizzle +
   Postgres do **Supabase** — o banco saiu do Neon no M-177).
2. **Espelho do motor** — `src/db/schema.ts`. Read-only. O motor **NUNCA** dá
   `drizzle-kit push`. Espelha **1:1 por tabela** as tabelas que o motor lê/
   escreve (pode ter MENOS tabelas que o canônico, nunca MENOS colunas numa
   tabela espelhada). Tabelas só-do-web (session, account, verification,
   stripe_webhook_events) não são espelhadas.
3. **Migrations SQL** — `web/drizzle/NNNN_*.sql`, escritas **à mão** e
   aplicadas no Supabase **ANTES do deploy** por
   `web/scripts/apply-migrations.mjs` (ordem lexicográfica, uma transação por
   arquivo, idempotente via tabela `_migrations_applied`).

> **`drizzle-kit generate` não serve:** o journal `web/drizzle/meta/_journal.json`
> parou na `0005`; da `0006` em diante as migrations são SQL manual. Gerar
> pelo drizzle-kit produziria um diff contra um snapshot velho (recriando
> tabelas que já existem). Escreva o SQL à mão, idempotente quando possível
> (`IF NOT EXISTS`).

## Fluxo obrigatório (canônico → espelho → migration → Supabase → deploy)

1. Edite o canônico `web/db/schema.ts`.
2. Se a tabela for espelhada, replique a MESMA mudança em `src/db/schema.ts`
   (colunas e índices; nome de coluna SQL idêntico).
3. Escreva a migration `web/drizzle/NNNN_*.sql` (próximo número livre) com
   cabeçalho "APLICAR NO BANCO ANTES DO DEPLOY".
4. Aplique no Supabase, de dentro de `web/`:
   `node scripts/apply-migrations.mjs "<DATABASE_URL>"` (ou com a env
   `DATABASE_URL` definida) e **confirme** na saída que a nova migration
   entrou (as já aplicadas aparecem como "já aplicada").
5. Só então faça o deploy (motor: `npm run deploy`; web: push → Vercel).

## Guard automático

```
node scripts/check-schema-drift.mjs
```

Falha (exit 1) se alguma tabela do espelho perder colunas que existem no
canônico. Roda no CI (job `motor` em `.github/workflows/ci.yml`).

## Regra inviolável

**NUNCA dê push de migração a partir do motor.** O motor só LÊ/ESCREVE linhas;
o schema é gerenciado exclusivamente pelo web + migrations SQL manuais
aplicadas por `web/scripts/apply-migrations.mjs`.
