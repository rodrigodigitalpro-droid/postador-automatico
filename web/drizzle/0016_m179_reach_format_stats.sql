-- M-179 Movimento 4 — Instrumentação de alcance (reach) e quadro formato×desempenho.
--
-- A coluna `reach` já existe em `publications` desde a baseline (0000).
-- Esta migration é ADITIVA PURA e idempotente (IF NOT EXISTS em tudo).
--
-- O que ela documenta/garante:
--   1) `reach` integer nullable — já presente; ADD COLUMN IF NOT EXISTS é no-op seguro.
--   2) `shares` integer nullable — idem (existente desde 0000; garante presença).
--
-- REGRA DO PROJETO: aplicar este ALTER no Supabase/Neon ANTES do deploy.
-- O orquestrador aplica; o agente apenas escreve o .sql.

-- Garante presença de `reach` (M-179: sem reach não dá pra separar "formato ruim"
-- de "distribuição zero" — é o sinal top do ranking do Instagram segundo os próprios
-- dados da plataforma).
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "reach" integer;
--> statement-breakpoint

-- Garante presença de `shares` (M-179: saves+shares/post é a régua viral M-141;
-- sem shares o quadro de formato×desempenho fica incompleto).
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "shares" integer;
