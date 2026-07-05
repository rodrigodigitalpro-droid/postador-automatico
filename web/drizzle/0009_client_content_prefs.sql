-- M-109 #controle-de-marca — dá ao CLIENTE o controle do conteúdo da própria
-- marca: 3 colunas em social_accounts para 3 controles que hoje são env GLOBAIS
-- do operador (trendjacking, slide de conversão do carrossel, voz do reel).
--
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts (web/db + espelho src/db) já foi atualizado para conter estas
-- colunas. Se o deploy subir antes deste SQL, o SELECT * do painel/motor veria
-- colunas que ainda não existem no banco e quebraria. Aplique este SQL primeiro,
-- confirme no Neon, só então faça o deploy.
--
-- DEFAULTS = comportamento ATUAL: nenhuma conta existente muda sem ação do
-- cliente (trendjacking e slide de conversão ficam LIGADOS como já estavam pelas
-- envs; a voz fica no padrão do sistema enquanto reel_voice for NULL).

ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "trendjacking_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "follow_slide_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- Nullable de propósito: NULL = "padrão do sistema" (envs mandam). Sem default.
ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "reel_voice" text;
