-- 0027_p0008_dm_replies.sql
--
-- P-0008/T-04, passo 3 (Playbook de @inteligenciafelix §8.17.1 e §8.17.3) —
-- CONSERTO DA GRAVAÇÃO DO COMENTÁRIO→DM, para TODAS as contas.
--
-- A §8.17.3 chama esta migração de "0026_social_selling.sql"; a 0026 já foi
-- usada pela Fase 15 (regras da marca), por isso esta é a 0027. Aqui entram SÓ
-- as colunas novas de dm_replies (§8.17.1). As colunas de social_accounts,
-- publications, comment_replies, comment_drafts e a tabela
-- ensaio_social_selling são dos passos 4 a 6 e entram com eles.
--
-- Status novos em dm_replies.status (texto, sem CHECK):
--   'enviando' → reserva gravada ANTES de chamar a Meta (D2/D9);
--   'incerto'  → reserva 'enviando' com mais de 1 h (a DM pode ter saído e a
--                gravação do resultado falhou); nunca reenvia.
--
-- APLICAR NO BANCO ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs):
-- o Drizzle passa a selecionar as colunas novas de dm_replies.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "message_id" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "recipient_igsid" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "comment_username" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "meta_code" integer;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "meta_subcode" integer;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "template_id" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "public_reply_text" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "public_reply_id" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "public_reply_status" text;
ALTER TABLE "dm_replies" ADD COLUMN IF NOT EXISTS "conferencia" text;

-- D9 — a varredura das reservas antigas ('enviando' há mais de 1 h).
CREATE INDEX IF NOT EXISTS "dm_replies_status_sent_at_idx" ON "dm_replies" ("status", "sent_at");
