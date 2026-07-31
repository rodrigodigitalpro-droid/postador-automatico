-- 0019_enqueue_runs_telemetry.sql
--
-- M-192 — TELEMETRIA DO ENQUEUE (enqueue_runs + enqueue_run_slots)
--
-- Problema (31/07/2026): quando o motor não cria post, o fundador só descobria
-- dias depois ao olhar o painel — o único registro ficava nos logs do Trigger.dev,
-- acessíveis apenas com credencial de produção. A causa raiz (rodízio caindo em
-- formatos desligados) passou despercebida por dias inteiros.
--
-- Solução: cada execução do cron enqueue-for-active-accounts grava duas linhas:
--   • enqueue_runs — cabeçalho da execução (quando, para qual conta, totais).
--   • enqueue_run_slots — detalhe de CADA slot (formato sorteado, lane usada,
--     motivo legível quando o slot ficou vazio). O motivo legível é o coração
--     desta feature: um contador sem motivo não teria resolvido o incidente.
--
-- RETENÇÃO: 30 dias. A limpeza roda no próprio cron (best-effort DELETE antes
-- de gravar); o banco free do Supabase não incha.
--
-- APLICAR NO SUPABASE À MÃO, ANTES DO DEPLOY
-- (regra drizzle-migration-ordering do projeto — ver MEMORY: drizzle-migration-ordering).
-- Esta migration é ADITIVA PURA e idempotente (IF NOT EXISTS em tudo).

-- ─── TABELA: enqueue_runs ────────────────────────────────────────────────────
-- Uma linha por execução do cron (ou disparo manual) por conta social.
CREATE TABLE IF NOT EXISTS "enqueue_runs" (
  "id"                 uuid    PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- Conta social que foi processada.
  "social_account_id"  text    NOT NULL,
  -- Usuário dono da conta.
  "user_id"            text    NOT NULL,
  -- Quando o enqueue rodou (UTC, com fuso).
  "ran_at"             timestamp with time zone DEFAULT now() NOT NULL,
  -- Quantos slots foram PLANEJADOS para este run (tamanho de publishTimes).
  "slots_planned"      integer NOT NULL DEFAULT 0,
  -- Quantos slots viraram publication de fato (enqueued++).
  "slots_enqueued"     integer NOT NULL DEFAULT 0,
  -- Motivo pelo qual a CONTA foi pulada inteiramente (null = não foi pulada).
  -- Ex.: "sem plano ativo", "fora dos dias da agenda", "ClientConfig inválido".
  "skip_reason"        text
);

--> statement-breakpoint

-- Query quente: buscar runs recentes de uma conta (painel / SQL diagnóstico).
CREATE INDEX IF NOT EXISTS "enqueue_runs_account_ran_idx"
  ON "enqueue_runs" ("social_account_id", "ran_at" DESC);

--> statement-breakpoint

-- Query quente: buscar runs recentes de um usuário.
CREATE INDEX IF NOT EXISTS "enqueue_runs_user_ran_idx"
  ON "enqueue_runs" ("user_id", "ran_at" DESC);

-- ─── TABELA: enqueue_run_slots ───────────────────────────────────────────────
-- Uma linha por SLOT de cada execução (1 slot = 1 horário planejado do dia).
-- O detalhe por slot é o que permite responder "por que não saiu post?".
CREATE TABLE IF NOT EXISTS "enqueue_run_slots" (
  "id"              uuid    PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- FK lógica para enqueue_runs (sem constraint FK para zero risco de deadlock
  -- durante a limpeza; a integridade é garantida pela lógica da aplicação).
  "run_id"          uuid    NOT NULL,
  -- Horário que este slot deveria publicar (UTC).
  "scheduled_for"   timestamp with time zone NOT NULL,
  -- Formato que o rodízio sorteou: 'image' | 'carousel' | 'video'.
  -- Null quando o slot foi pulado por slot ocupado (sem sorteio).
  "format_picked"   text,
  -- Lane que SERVIU o slot:
  --   'tweet-reel'       → radar-autopilot (M-119c)
  --   'tweet-print'      → radar-print (M-167)
  --   'carousel-radar'   → radar-carousel (M-179)
  --   'geracao-normal'   → enqueue-content (geração IA do zero)
  --   'slot-ocupado'     → janela já ocupada por post agendado (M-138)
  --   'vazio'            → nenhuma lane serviu (ver empty_reason)
  "lane_used"       text,
  -- Motivo legível em PT-BR quando lane_used = 'vazio' ou 'slot-ocupado'.
  -- É o coração desta feature: permite diagnóstico sem acessar logs do Trigger.
  -- Ex.: "carrossel gerado desligado pelo M-187 e sem candidato radar com 2+ fotos",
  --       "imagem gerada desligada pelo M-187 e sem candidato x-text no radar".
  "empty_reason"    text,
  -- Quando este slot foi registrado.
  "created_at"      timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

-- Query quente: todos os slots de um run (join para diagnóstico detalhado).
CREATE INDEX IF NOT EXISTS "enqueue_run_slots_run_idx"
  ON "enqueue_run_slots" ("run_id");
