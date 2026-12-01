-- 0025_fase14_x_watchlist_sweeps.sql
--
-- Fase 14 (item 1b, ajuste da revisão) — MEMÓRIA DA VARREDURA DO X
-- (x_watchlist_sweeps)
--
-- CONTEXTO (revisão do item 1b, 01/12/2026): o leitor do X ganhou orçamento de
-- tempo, banco de contas e rodízio, mas a varredura não levava nada de uma
-- execução para a outra. Em produção isso dava: (a) toda varredura completa,
-- na ordem da lista — quando o orçamento acabava, ficava sem tentativa sempre
-- o mesmo fim de fila; (b) a regra "quem ficou sem leitura entra primeiro na
-- seguinte" nunca agia; (c) com as 6 varreduras por dia da Etapa 1, a leitura
-- ficava colada nos 300 s em todas (~1.650 s/dia). Esta tabela é a memória:
-- uma linha por varredura, com as contas que ficaram sem leitura, se foi a
-- completa do dia e a duração real. A varredura seguinte lê a anterior.
--
-- NUMERAÇÃO: a 0024 está reservada na 14-ESPEC para a tabela
-- viral_candidate_signals do item 1c, que ainda não foi escrito; por isso
-- esta é a 0025. As duas são tabelas novas e independentes — a ordem de
-- aplicação entre elas não importa.
--
-- Nenhuma coluna nova em tabela existente. O motor lê e grava esta tabela
-- sempre em try/catch: um deploy antes desta migration não quebra nada — a
-- varredura só fica como antes (completa, sem pendentes), com aviso no log.
--
-- APLICAR NO SUPABASE ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs).
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

CREATE TABLE IF NOT EXISTS "x_watchlist_sweeps" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "ran_at"         timestamp with time zone DEFAULT now() NOT NULL,
  -- Dono do radar (VIRAL_RADAR_USER_ID). Conta de cliente não tem linha aqui.
  "user_id"        text NOT NULL,
  -- true = varredura completa (a 1ª do dia, lê todas); false = de rodízio.
  "full_sweep"     boolean NOT NULL,
  -- Semente do rodízio desta varredura.
  "seed"           integer,
  -- Contas planejadas, contas lidas e candidatos que a leitura rendeu.
  "accounts"       integer NOT NULL DEFAULT 0,
  "accounts_read"  integer NOT NULL DEFAULT 0,
  "candidates"     integer NOT NULL DEFAULT 0,
  -- Duração real da leitura (é o que se mede antes de ligar mais varreduras).
  "duration_ms"    integer,
  -- Resumo por passada e por endpoint (a mesma linha do log "[x-watchlist] varredura").
  "summary"        text,
  -- JSON com os handles que ficaram sem leitura, na ordem em que entram na seguinte.
  "pending"        text NOT NULL DEFAULT '[]'
);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "x_watchlist_sweeps_user_ran_idx"
  ON "x_watchlist_sweeps" ("user_id", "ran_at" DESC);
