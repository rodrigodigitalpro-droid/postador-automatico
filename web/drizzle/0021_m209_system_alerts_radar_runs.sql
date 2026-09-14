-- 0021_m209_system_alerts_radar_runs.sql
--
-- M-209 — LOG DE ALERTAS (system_alerts) · M-213 — TELEMETRIA DO RADAR (radar_runs)
--
-- CONTEXTO (auditoria de 14/09/2026, medido em produção):
--   • O dono NUNCA recebeu um e-mail do motor. O Resend rejeita com 403
--     ("domain is not verified"): 16/16 avisos da guarda diária foram
--     engolidos, 6/6 alertas do watchdog viraram run FAILED, e o relatório
--     semanal saiu com sent:0 em 9/9 semanas, em 6 versões — sempre VERDE.
--     "Silêncio = tudo certo" nunca foi verdade porque o silêncio não era
--     auditável. system_alerts grava TODO alerta ANTES de tentar entregar:
--     o painel mostra o que aconteceu mesmo quando o e-mail morre.
--   • O radar rodou 22/22 dias mas inseriu 0 candidatos em 9 deles, e o
--     dado não distinguia "rodou e não achou" de "não rodou" (o único traço
--     era um efeito colateral em comment_drafts). radar_runs é a linha de
--     execução persistida, como enqueue_runs é para o enqueue (M-192).
--
-- APLICAR NO SUPABASE À MÃO, ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs).
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

-- ─── TABELA: system_alerts ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "system_alerts" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
  -- Dono a quem o alerta diz respeito (null = operacional/global).
  "user_id"       text,
  -- Quem gerou: 'watchdog' | 'daily-guard' | 'send-weekly-report' | 'collect-insights' | 'publish-approved' | ...
  "source"        text NOT NULL,
  -- 'info' | 'warn' | 'error'
  "severity"      text NOT NULL,
  "subject"       text NOT NULL,
  "body"          text NOT NULL,
  -- Como foi entregue: 'domain' (remetente próprio) | 'sandbox' (onboarding@resend.dev) | null (não entregue).
  "delivered_via" text,
  "delivered_at"  timestamp with time zone,
  -- Motivo da não-entrega (Resend 403, sem destinatário, sem chave...).
  "error"         text
);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "system_alerts_created_idx"
  ON "system_alerts" ("created_at" DESC);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "system_alerts_user_created_idx"
  ON "system_alerts" ("user_id", "created_at" DESC);

--> statement-breakpoint

-- ─── TABELA: radar_runs ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "radar_runs" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "ran_at"              timestamp with time zone DEFAULT now() NOT NULL,
  "user_id"             text NOT NULL,
  -- Quem disparou: 'cron' | 'guard' (varredura de resgate) | 'manual' (painel).
  "trigger"             text NOT NULL,
  -- Semente da rotação de queries (rotationWindowIndex) e o deslocamento aplicado.
  "seed"                integer,
  "seed_offset"         integer NOT NULL DEFAULT 0,
  "found"               integer NOT NULL DEFAULT 0,
  "rejected_heuristic"  integer NOT NULL DEFAULT 0,
  "deduped"             integer NOT NULL DEFAULT 0,
  "rejected_judge"      integer NOT NULL DEFAULT 0,
  "inserted"            integer NOT NULL DEFAULT 0,
  "expired"             integer NOT NULL DEFAULT 0,
  "duration_ms"         integer,
  "error"               text
);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "radar_runs_user_ran_idx"
  ON "radar_runs" ("user_id", "ran_at" DESC);
