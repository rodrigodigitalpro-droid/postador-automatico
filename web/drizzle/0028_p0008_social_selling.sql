-- 0028_p0008_social_selling.sql
--
-- P-0008/T-05, passos 4 a 6 (Playbook de @inteligenciafelix §8.17.3) — o
-- resto da migração aditiva do social selling. A 0027 trouxe as colunas de
-- dm_replies (passo 3).
--
-- Tudo POR CONTA: social_accounts.social_selling (jsonb) nulo = comportamento
-- de hoje. Nenhuma conta muda sem o bloco.
--
-- Reuso da Fase 15 (migração 0026), sem coluna duplicada: a `fonte_url` da
-- §8.17.3 é publications.source_url; `comercial` é publications.commercial;
-- `programa` é publications.affiliate_program.
--
-- Fora daqui (passo 9, pauta de terceiros): as colunas de comment_drafts.
--
-- APLICAR NO BANCO ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs):
-- o Drizzle passa a selecionar as colunas novas.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

-- O bloco da §11.5 por conta (respostas, comment_dm, pauta_terceiros), mais os
-- registros do robô (app_review_aprovada_em, entrega_confirmada_em,
-- papeis_lidos_em, desligado_em, desligado_motivo...).
ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "social_selling" jsonb;

-- Campos do post que a §11 usa (RB76, RB80, RB82 a RB87, RB93).
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "ferramenta" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "custo" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "captura_em" timestamp with time zone;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "cta_tipo" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "dm_material" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "dm_confirmacao" boolean DEFAULT false NOT NULL;

-- Respostas pelos modelos (RB72, RB77, RB78, RB80, RB103).
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "intencao" text;
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "motor_usado" text;
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "template_id" text;
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "conferencia" text;
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "area" text;
ALTER TABLE "comment_replies" ADD COLUMN IF NOT EXISTS "reply_comment_id" text;

-- O ensaio dos passos 4 e 6: o robô monta, confere e grava AQUI, sem
-- publicar. Nada lê esta tabela para decidir envio; comment_id SEM único, de
-- propósito (o ensaio nunca bloqueia o comentário para as regras normais).
CREATE TABLE IF NOT EXISTS "ensaio_social_selling" (
  "id"                text PRIMARY KEY NOT NULL,
  "social_account_id" text NOT NULL,
  "publication_id"    text,
  "comment_id"        text NOT NULL,
  -- resposta | dm | resposta_publica
  "tipo"              text NOT NULL,
  "texto"             text,
  "template_id"       text,
  "intencao"          text,
  "conferencia"       text,
  "criado_em"         timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ensaio_social_selling_comment_idx"
  ON "ensaio_social_selling" ("comment_id", "tipo");
CREATE INDEX IF NOT EXISTS "ensaio_social_selling_account_idx"
  ON "ensaio_social_selling" ("social_account_id", "criado_em");
