-- M-183 — PERFIS DESCOBERTOS PARA A PAUTA DE COMENTÁRIOS (comment_targets)
--
-- O motor descobre perfis-alvo do nicho via Gemini + Google Search grounding
-- e os VALIDA via IG business_discovery antes de persistir. Zero curadoria
-- manual (mandato M-183). A pauta diária usa estes perfis sem precisar de
-- COMMENT_AGENDA_IG_PROFILES (env continua válida como adição manual opcional).
--
-- HONESTIDADE DE DADOS: só entra handle confirmado pela API real.
-- status: 'active' (em uso) | 'rejected' (reprovado ou inativo).
--
-- APLICAR NO SUPABASE/NEON À MÃO, ANTES DO DEPLOY
-- (regra drizzle-migration-ordering do projeto).
-- Esta migration é ADITIVA PURA e idempotente (IF NOT EXISTS em tudo).

CREATE TABLE IF NOT EXISTS "comment_targets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- Dono da pauta — particionamento por usuário (IDOR).
  "user_id" text NOT NULL,
  -- Rede social: 'instagram' por ora.
  "platform" text NOT NULL DEFAULT 'instagram',
  -- @handle sem o @ (ex.: 'rowancheung').
  "username" text NOT NULL,
  -- Seguidores no momento da validação.
  "followers" integer,
  -- 'active' | 'rejected'
  "status" text NOT NULL DEFAULT 'active',
  -- Motivo de rejeição (legível; null quando status='active').
  "reason" text,
  -- Quando o motor descobriu este perfil.
  "discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
  -- Quando a descoberta/validação rodou pela última vez (controle semanal).
  "last_checked_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

-- Dedup: mesmo handle não entra duas vezes pro mesmo usuário/plataforma.
CREATE UNIQUE INDEX IF NOT EXISTS "comment_targets_user_platform_username_idx"
  ON "comment_targets" ("user_id", "platform", "username");

--> statement-breakpoint

-- Query quente: perfis ativos de um usuário.
CREATE INDEX IF NOT EXISTS "comment_targets_user_status_idx"
  ON "comment_targets" ("user_id", "status");
