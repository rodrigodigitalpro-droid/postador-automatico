-- AUD-F5 — Sincronia de schema: índices das queries quentes + limpeza da
-- coluna depreciada `impressions`.
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts (web/db + espelho src/db) já foi atualizado para conter estes
-- índices e NÃO conter mais `impressions`. Se o deploy subir antes deste SQL,
-- o drizzle-kit tentaria recriar os índices e o SELECT do painel ainda veria
-- a coluna. Aplique este SQL primeiro, confirme no Neon, só então faça o deploy.

-- ── Índice composto da query quente do publish-approved (motor) ──
-- WHERE status='approved' AND (scheduled_for IS NULL OR scheduled_for <= now).
-- Cobre o filtro por status + a janela de agendamento num único índice.
CREATE INDEX IF NOT EXISTS "publications_status_scheduled_idx"
	ON "publications" USING btree ("status","scheduled_for");
--> statement-breakpoint

-- ── Índice COVERING da checagem anti-repetição (getRecentAssetIds) ──
-- WHERE provider=? AND used_at>=? SELECT asset_id → index-only scan.
-- Nome distinto do já-existente media_usage_provider_used_idx (provider,used_at)
-- para não colidir: CREATE ... IF NOT EXISTS com o MESMO nome viraria no-op
-- silencioso e o índice covering nunca seria criado.
CREATE INDEX IF NOT EXISTS "media_usage_provider_used_asset_idx"
	ON "media_usage" USING btree ("provider","used_at","asset_id");
--> statement-breakpoint

-- ── Limpeza: coluna `impressions` depreciada (Meta Graph API v22) ──
-- Sempre null, nunca escrita pelo motor (trigger/collect-insights.ts) e não
-- lida por nenhuma página do painel. Removida do schema em AUD-F5.
ALTER TABLE "publications" DROP COLUMN IF EXISTS "impressions";
