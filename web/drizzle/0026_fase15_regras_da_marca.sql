-- 0026_fase15_regras_da_marca.sql
--
-- Fase 15 — REGRAS DA MARCA PARA O ROBÔ (o que o loop de aprendizado precisa)
-- Especificação: .planning/phases/15-regras-da-marca-e-loop/15-ESPEC.md
--
-- M-271 — RETRATOS FIXOS DE 24 h E 7 d (publication_metric_snapshots)
--   O collect-insights sobrescreve reach/views/etc. a cada 6 h; a regra do
--   "3x a mediana" (vis_7d) e o alerta de 24 h precisam do número congelado.
--   Uma linha por (post, rede, marco), gravada uma vez e nunca reescrita.
--
-- M-272 — MARCAS POR POST (colunas novas em publications)
--   linha editorial da marca, molde de abertura, semente, fonte primária,
--   série/episódio, avatar de IA e relação comercial.
--
-- M-273 — RÓTULO DE IA PELA API (colunas novas em publication_targets)
--   se o rótulo foi enviado no container e o que a rede devolveu na leitura.
--
-- APLICAR NO BANCO ANTES DO DEPLOY DO MOTOR E DO PAINEL
-- (node web/scripts/apply-migrations.mjs): o Drizzle passa a selecionar as
-- colunas novas de publications e publication_targets.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo); nenhum dado existente muda.

CREATE TABLE IF NOT EXISTS "publication_metric_snapshots" (
  "id"                  text PRIMARY KEY NOT NULL,
  "publication_id"      text NOT NULL REFERENCES "publications"("id") ON DELETE CASCADE,
  "platform"            text NOT NULL,
  "checkpoint"          text NOT NULL,
  "views"               integer,
  "reach"               integer,
  "likes"               integer,
  "comments"            integer,
  "saves"               integer,
  "shares"              integer,
  "avg_watch_ms"        integer,
  "hours_after_publish" real NOT NULL,
  "collected_at"        timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "publication_metric_snapshots_pub_platform_cp_idx"
  ON "publication_metric_snapshots" ("publication_id", "platform", "checkpoint");

ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "brand_line" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "opening_mold" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "seed_type" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "seed_url" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "source_url" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "series_name" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "episode_number" integer;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "has_ai_avatar" boolean DEFAULT false NOT NULL;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "commercial" text DEFAULT 'nenhum' NOT NULL;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "affiliate_program" text;

ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "ai_label_sent" boolean;
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "ai_label_check" text;
ALTER TABLE "publication_targets" ADD COLUMN IF NOT EXISTS "ai_label_checked_at" timestamp with time zone;
