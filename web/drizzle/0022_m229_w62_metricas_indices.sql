-- 0022_m229_w62_metricas_indices.sql
--
-- M-229 — MÉTRICAS DE REEL E POR REDE · W-62 — ÍNDICES, RATE LIMIT E CAMPOS DO WEB
--
-- CONTEXTO:
--   • O collect-insights coletava só reach/likes/comments/saves/shares. Para
--     reel, o sinal que a Meta mais pesa é views + tempo médio assistido —
--     nunca guardados. publications.views / publications.avg_watch_ms passam
--     a recebê-los (3ª chamada tolerante, flag INSIGHTS_REEL_METRICS).
--   • Num post multi-rede (IG + Threads) as métricas do Threads eram
--     descartadas: as colunas de publications são um conjunto só e o IG manda.
--     publication_targets ganha reach/likes/comments/shares POR REDE.
--   • Índices para as queries quentes do web: webhook do Stripe por
--     stripe_subscription_id, verificação do Better Auth por identifier e o
--     histórico/fila por usuário (publications).
--   • rate_limit: tabela no formato do Better Auth 1.6.x (model "rateLimit":
--     key único, count, lastRequest em epoch ms — bigint) para o rate limit
--     com storage "database" (sobrevive entre instâncias serverless).
--   • "user".onboarding_prefs: preferências do onboarding (JSON em texto).
--   • brand_strategies.gen_count / gen_window_start: teto de gerações de
--     estratégia por janela (proteção de custo de IA).
--
-- APLICAR NO BANCO À MÃO, ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs).
-- O motor (collect-insights) e o web passam a LER/ESCREVER estas colunas — sem
-- a migration, o SELECT de publications/publication_targets quebra.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo). Sem CONCURRENTLY: o
-- aplicador roda cada arquivo dentro de uma transação.

-- ─── M-229: métricas de reel em publications ─────────────────────────────────
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "views" integer;
--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "avg_watch_ms" integer;
--> statement-breakpoint

-- ─── M-229: métricas POR REDE em publication_targets ─────────────────────────
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "reach" integer;
--> statement-breakpoint
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "likes" integer;
--> statement-breakpoint
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "comments" integer;
--> statement-breakpoint
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "shares" integer;
--> statement-breakpoint

-- ─── W-62: índices das queries quentes ───────────────────────────────────────
CREATE INDEX IF NOT EXISTS "subscriptions_stripe_subscription_id_idx"
  ON "subscriptions" ("stripe_subscription_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "verification_identifier_idx"
  ON "verification" ("identifier");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "publications_user_created_idx"
  ON "publications" ("user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "publications_user_status_published_idx"
  ON "publications" ("user_id", "status", "published_at");
--> statement-breakpoint

-- ─── W-62: rate limit do Better Auth (storage "database") ────────────────────
CREATE TABLE IF NOT EXISTS "rate_limit" (
  "id"           text PRIMARY KEY NOT NULL,
  "key"          text NOT NULL,
  "count"        integer NOT NULL,
  -- epoch em ms (Date.now()) — o Better Auth declara bigint.
  "last_request" bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rate_limit_key_idx"
  ON "rate_limit" ("key");
--> statement-breakpoint

-- ─── W-62: preferências do onboarding ────────────────────────────────────────
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "onboarding_prefs" text;
--> statement-breakpoint

-- ─── W-62: teto de gerações de estratégia por janela ─────────────────────────
ALTER TABLE "brand_strategies" ADD COLUMN IF NOT EXISTS "gen_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "brand_strategies" ADD COLUMN IF NOT EXISTS "gen_window_start" timestamp with time zone;
