-- M-114 #comment-to-DM — o MECANISMO do funil comentário→direct.
--
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts (web/db + espelho src/db) já foi atualizado com as colunas novas
-- (social_accounts.comment_dm_enabled, publications.dm_keyword) e a tabela
-- dm_replies. Se o deploy subir ANTES deste SQL, um SELECT * de social_accounts/
-- publications veria colunas que ainda não existem no banco → quebra. Aplique
-- este SQL primeiro, confirme no Neon, só então faça o deploy. NÃO rode
-- drizzle-kit push a partir do motor.
--
-- ADITIVA e IDEMPOTENTE (IF NOT EXISTS): rodar de novo é seguro.
--
-- INVERSÃO DE HONESTIDADE (contexto): a IA CONTINUA proibida de escrever
-- promessa de DM (trava DM_DELIVERY_RE no quality-gate). Quem escreve a linha
-- "Comenta LINK que eu te mando o link no direct" é o MOTOR, deterministicamente,
-- SÓ quando a entrega é GARANTIDA (conta com comment_dm_enabled=true + post com
-- trackedUrl real + cron comment-dm ativo). Promessa só existe onde a entrega
-- existe. Por isso comment_dm_enabled nasce OPT-IN (default false).

-- OPT-IN do funil por conta (default false — nenhuma conta existente muda).
ALTER TABLE "social_accounts"
  ADD COLUMN IF NOT EXISTS "comment_dm_enabled" boolean DEFAULT false NOT NULL;

--> statement-breakpoint
-- Keyword do funil por publicação (NULL = post sem funil DM). Setada pelo motor
-- no enqueue-content junto com o append da linha de convite na legenda.
ALTER TABLE "publications"
  ADD COLUMN IF NOT EXISTS "dm_keyword" text;

--> statement-breakpoint
-- Idempotência do funil: 1 DM por comentário (unique em comment_id).
-- gen_random_uuid() é BUILT-IN no PG 13+ (Neon roda 15+) — sem CREATE EXTENSION.
CREATE TABLE IF NOT EXISTS "dm_replies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- id do comentário no Instagram — trava de idempotência
  "comment_id" text NOT NULL UNIQUE,
  "publication_id" text NOT NULL,
  "user_id" text NOT NULL,
  -- 'sent' | 'failed'
  "status" text NOT NULL,
  -- motivo da falha legível (NULL quando status='sent')
  "fail_reason" text,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
-- Query do cron (comentários já atendidos por publicação).
CREATE INDEX IF NOT EXISTS "dm_replies_publication_idx"
  ON "dm_replies" ("publication_id");
