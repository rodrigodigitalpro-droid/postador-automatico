-- M-159 — Juiz conselheiro do radar: quando o juiz NÃO gera a frase, ele grava
-- a opinião aqui e o card mostra ("conexão fraca com o nicho porque X — você
-- decide"). Nunca recusa em silêncio (regra editorial do fundador, 18/07/2026).
-- REGRA DO PROJETO: aplicar este ALTER no Neon ANTES do deploy (SELECTs do
-- Drizzle listam todas as colunas mapeadas — coluna ausente quebra o radar).
ALTER TABLE viral_candidates ADD COLUMN IF NOT EXISTS judge_note text;
