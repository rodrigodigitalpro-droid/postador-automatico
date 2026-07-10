-- M-119c #radar-no-piloto — o Radar de Virais (M-111) passa a ABASTECER o
-- piloto automático: no dia de reel, se houver candidato 'new' com vídeo
-- baixável, o motor monta o tweet-reel sozinho (com crédito da fonte na
-- legenda) em vez de gerar o reel animado. Esta coluna é o GATE POR CONTA.
--
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts (web/db + espelho src/db) já foi atualizado com a coluna
-- social_accounts.radar_autopilot_enabled. Se o deploy subir ANTES deste SQL,
-- um SELECT * de social_accounts veria uma coluna que ainda não existe no
-- banco → quebra. Aplique este SQL primeiro, confirme no Neon, só então faça
-- o deploy. NÃO rode drizzle-kit push a partir do motor.
--
-- ADITIVA e IDEMPOTENTE (IF NOT EXISTS): rodar de novo é seguro.
--
-- DEFAULT TRUE de propósito (diferente do opt-in do comment-dm): o radar já é
-- restrito ao fundador via env VIRAL_RADAR_USER_ID — sem candidato no radar a
-- coluna é inerte pra qualquer outra conta, então o blast radius é mínimo e o
-- fundador quer o comportamento ligado por padrão. Há ainda o kill-switch
-- global por env (RADAR_AUTOPILOT) no motor.

ALTER TABLE "social_accounts"
  ADD COLUMN IF NOT EXISTS "radar_autopilot_enabled" boolean DEFAULT true NOT NULL;
