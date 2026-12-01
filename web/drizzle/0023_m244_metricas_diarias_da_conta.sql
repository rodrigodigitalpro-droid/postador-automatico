-- 0023_m244_metricas_diarias_da_conta.sql
--
-- M-244 — CRESCIMENTO DIA A DIA (account_metrics_daily)
--
-- CONTEXTO (mandato do fundador, 25/11/2026: "monitorar os resultados (...)
-- fazendo com que o número de seguidores, espectadores e engajadores aumentem
-- dia após dia"): "espectadores e engajadores" por dia vêm dos insights da
-- CONTA na Graph API (reach, views, accounts_engaged…; disponíveis abaixo de
-- 100 seguidores — follows_and_unfollows não). Seguidores por dia já existem
-- em follower_snapshots.
--
-- O motor de experimentos que dividia este arquivo (M-245) foi DESCARTADO em
-- 01/12/2026 por decisão do fundador ("não criar nada do zero"): as tabelas
-- experiments/experiment_assignments nunca foram aplicadas e saíram daqui.
--
-- Nenhuma coluna nova em tabela existente (publications intacta): um deploy
-- antes desta migration não quebra leitura nenhuma — só o recurso novo fica
-- vazio.
--
-- APLICAR NO SUPABASE ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs).
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

CREATE TABLE IF NOT EXISTS "account_metrics_daily" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "social_account_id"   text NOT NULL,
  -- Dia BRT, 'YYYY-MM-DD'.
  "day"                 text NOT NULL,
  "reach"               integer,
  "views"               integer,
  "accounts_engaged"    integer,
  "total_interactions"  integer,
  "likes"               integer,
  "comments"            integer,
  "shares"              integer,
  "saves"               integer,
  -- A Meta atrasa até 48 h: o mesmo dia é recoletado e sobrescrito.
  "collected_at"        timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "account_metrics_daily_account_day_idx"
  ON "account_metrics_daily" ("social_account_id", "day");
