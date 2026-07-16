-- M-140 — Variante de mídia POR REDE (2026-07-16).
-- O reel passa a existir em DUAS variantes a partir de um único render:
--   media_url          → COM trilha de biblioteca (IG/Threads/TikTok + preview)
--   media_url_no_music → SEM trilha (YouTube — Content ID reivindica Pixabay
--                        e Short >60s com claim é bloqueado; caso real 15/07)
-- NULL = uma variante só (post antigo ou reel sem música); o publicador cai
-- no fallback (resolvePublishMediaUrl: youtube usa no_music ?? media_url).
--
-- REGRA DO PROJETO: aplicar este ALTER no Neon ANTES do deploy do motor/web
-- (coluna nova no schema Drizzle quebra SELECT enquanto ela não existe).

ALTER TABLE publications ADD COLUMN IF NOT EXISTS media_url_no_music text;
