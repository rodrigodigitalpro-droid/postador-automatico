# Sincronia de schema (AUD-F5)

Existem TRÊS representações do mesmo schema. Elas saem de sincronia em silêncio
se editadas à mão sem processo — o que **já causou incidente em produção**
(coluna adicionada ao schema antes do `ALTER` quebrou `SELECT *` no Neon).

## As três camadas

1. **Canônico** — `web/db/schema.ts`. Única fonte de verdade (Drizzle + Neon).
2. **Espelho do motor** — `src/db/schema.ts`. Read-only. O motor **NUNCA** dá
   `drizzle-kit push`. Espelha **1:1 por tabela** as tabelas que o motor lê/
   escreve (pode ter MENOS tabelas que o canônico, nunca MENOS colunas numa
   tabela espelhada). Tabelas só-do-web (session, account, verification,
   stripe_webhook_events) não são espelhadas.
3. **Migrations SQL** — `web/drizzle/NNNN_*.sql`. Aplicadas **à mão no Neon
   ANTES do deploy**.

## Fluxo obrigatório (canônico → espelho → migration → Neon → deploy)

1. Edite o canônico `web/db/schema.ts`.
2. Se a tabela for espelhada, replique a MESMA mudança em `src/db/schema.ts`
   (colunas e índices; nome de coluna SQL idêntico).
3. Escreva a migration `web/drizzle/NNNN_*.sql` com cabeçalho
   "APLICAR NO NEON À MÃO, ANTES DO DEPLOY".
4. Aplique o SQL no Neon e **confirme** que rodou.
5. Só então faça o deploy (motor: `npm run deploy`; web: push → Vercel).

## Guard automático

```
node scripts/check-schema-drift.mjs
```

Falha (exit 1) se alguma tabela do espelho perder colunas que existem no
canônico. Roda no CI (job `motor` em `.github/workflows/ci.yml`).

## Regra inviolável

**NUNCA dê push de migração a partir do motor.** O motor só LÊ/ESCREVE linhas;
o schema é gerenciado exclusivamente pelo web + migrations manuais no Neon.
