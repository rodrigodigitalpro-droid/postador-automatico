-- AUD-F4 — Blindagem do billing Stripe (idempotência + guard de ordem).
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts passa a referenciar estas colunas/tabela; se o deploy subir
-- antes do ALTER, o webhook quebra ao inserir/atualizar. Aplique este SQL
-- primeiro, confirme no Neon, só então faça o deploy.

-- Dedupe de retries do Stripe: 1 linha por event.id (PK). O INSERT
-- onConflictDoNothing().returning() no webhook usa esta PK como trava atômica.
CREATE TABLE IF NOT EXISTS "stripe_webhook_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"event_created_at" timestamp NOT NULL,
	"processed_at" timestamp DEFAULT now() NOT NULL
);

-- Guard de ordem: carimbo do event.created do ÚLTIMO evento APLICADO na linha.
-- Nullable — linhas legadas ainda não receberam evento do Stripe.
ALTER TABLE "subscriptions" ADD COLUMN "last_stripe_event_at" timestamp;
