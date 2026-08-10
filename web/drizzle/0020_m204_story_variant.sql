-- M-204 — variante de Story para reel acima de 60s.
--
-- CONTEXTO: o Instagram recusa container de STORIES com vídeo acima de 60s
-- ("60 seconds maximum" na referência oficial do POST /{ig-user-id}/media).
-- Reels aceita 15min, então o mesmo arquivo passa no feed e falha no Story —
-- foi o que aconteceu em 09/08/2026 com um reel de 66,97s.
--
-- O guard de 60s JÁ EXISTIA em multi-publisher.ts desde o M-199, mas era
-- inerte: dependia de `pub.durationSeconds`, e a coluna nunca foi criada
-- (o M-199 registrou a decisão de não criar, achando que "quase não ocorre").
-- Medindo o histórico real: ~1 em 4 reels passa do teto.
--
-- Ambas as colunas são NULLABLE e sem default — retrocompatíveis. Linha
-- antiga com NULL em duration_seconds cai no comportamento anterior (o guard
-- não dispara), e story_media_url NULL significa "a própria media_url serve".
--
-- ORDEM OBRIGATÓRIA: aplicar ESTE arquivo no banco ANTES de deployar o motor.
-- Adicionar a coluna ao schema Drizzle sem aplicar o ALTER quebra todo SELECT
-- da tabela — o Drizzle passa a pedir a coluna e o Postgres não a tem.

ALTER TABLE publications ADD COLUMN IF NOT EXISTS story_media_url text;
ALTER TABLE publications ADD COLUMN IF NOT EXISTS duration_seconds real;
