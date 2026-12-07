-- 0030_p0009_revisao.sql
--
-- P-0009 — o PORTÃO DO REVISOR (decisão do dono de 06/12/2026: qualidade antes
-- de volume). O produtor gera o post com antecedência e grava com
-- revisao = 'aguardando'; só publica o que estiver com revisao = 'aprovado',
-- com quem aprovou e quando. Post não liberado até a hora da vaga expira com o
-- motivo e nunca sai sem revisão.
--
-- PREPARADA, NÃO APLICADA. Aplicar no banco (Supabase) ANTES do deploy 2, com
-- o ok do dono (node web/scripts/apply-migrations.mjs): o publish-approved e a
-- task do produtor passam a ler estas colunas.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo). Posts antigos e de
-- clientes ficam com revisao NULL, e o portão só vale para origem = 'produtor'.

-- aguardando | aprovado | devolvido | expirado (NULL = fora do portão)
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "revisao" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "revisao_por" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "revisao_em" timestamp with time zone;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "revisao_motivo" text;

-- a fila do Revisor: os posts do produtor que esperam
CREATE INDEX IF NOT EXISTS "publications_revisao_idx" ON "publications" ("revisao") WHERE "revisao" IS NOT NULL;
