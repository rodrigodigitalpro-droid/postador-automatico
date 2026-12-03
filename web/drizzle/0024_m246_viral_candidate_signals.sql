-- 0024_m246_viral_candidate_signals.sql
--
-- Fase 14 (item 1c) — SINAIS DO CANDIDATO DO RADAR
-- (viral_candidate_signals)
--
-- CONTEXTO (plano da Fase 14, aprovado em 01/12/2026): o radar passa a
-- escolher o vídeo pelo que é ATUAL e está estourando, e para isso precisa
-- guardar, por candidato, o que hoje só existe na memória da varredura ou nem
-- existe: a data REAL do post (discovered_at é a hora em que o motor achou), a
-- duração, os números na 1ª e na última leitura, a velocidade (views por
-- hora), a razão contra a mediana do autor, a pré-nota, a classe e a nota do
-- juiz, o resultado da conferência visual e quantas vezes a legenda falhou na
-- montagem. E a conta LIDA (source_handle): no repost, viral_candidates.author
-- é o autor ORIGINAL, então a conta que rende por repost nunca aparecia como
-- "quente" no rodízio da watchlist do X.
--
-- POR QUE TABELA NOVA, E NÃO COLUNAS EM viral_candidates: há select() sem
-- lista de colunas nessa tabela (painel e motor) e o Drizzle lista todas as
-- colunas em todo INSERT — coluna nova quebra leitura e gravação se o deploy
-- chegar antes da migration. Com a tabela à parte, o motor lê e grava sempre
-- em try/catch (src/intelligence/radar-signals.ts): um deploy antes desta
-- migration não quebra nada — o radar só segue sem os sinais (fila na ordem
-- antiga, contas quentes só pelo autor do candidato), com um aviso no log.
--
-- Uma linha por candidato: a chave é o próprio id do candidato. A FK com ON
-- DELETE CASCADE faz a linha sair junto com ele — é o que cobre a exclusão de
-- conta (o painel apaga os viral_candidates do usuário, e não há mais nada a
-- apagar à mão).
--
-- NUMERAÇÃO: a 0025 (x_watchlist_sweeps) nasceu antes, no ajuste da revisão do
-- item 1b, com esta 0024 já reservada. São tabelas independentes: a ordem de
-- aplicação entre as duas não importa (o aplicador registra por nome de
-- arquivo e aplica a que faltar).
--
-- Só tipos que scripts/check-schema-drift.mjs enxerga (text, integer, real,
-- boolean, timestamp, uuid). Nenhuma coluna nova em tabela existente.
--
-- APLICAR NO SUPABASE ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs).
-- Aditiva pura e idempotente (IF NOT EXISTS). É um statement só, de propósito:
-- a FK vai DENTRO do CREATE TABLE — ou existe a tabela com a FK, ou não existe
-- nada. Por isso este arquivo não leva o marcador de quebra de statement das
-- migrations vizinhas: não há um segundo statement para separar.

CREATE TABLE IF NOT EXISTS "viral_candidate_signals" (
  -- O candidato (viral_candidates.id). Uma linha por candidato.
  "candidate_id"      uuid PRIMARY KEY NOT NULL,
  -- Conta LIDA da watchlist do X em cuja página o post apareceu (handle sem @).
  -- No repost é diferente de viral_candidates.author (o autor original).
  -- Gravada uma vez, na descoberta. Fica null em candidato colado no painel ou
  -- achado pela ponte (ninguém leu a página de uma conta).
  "source_handle"     text,
  -- Quando o autor postou — a idade REAL do post.
  "posted_at"         timestamp with time zone,
  -- Duração do vídeo em segundos (null em post de texto).
  "duration_s"        real,
  -- Seguidores do autor do post.
  "author_followers"  integer,
  -- Números na 1ª leitura (a da descoberta): gravados uma vez, nunca sobrescritos.
  "views_first"       integer,
  "likes_first"       integer,
  "sampled_first_at"  timestamp with time zone,
  -- Números na leitura mais recente (a montagem relê o post antes de montar).
  "views_last"        integer,
  "likes_last"        integer,
  "sampled_last_at"   timestamp with time zone,
  -- Views por hora de vida (da leitura que gravou o valor).
  "vph"               real,
  -- Quanto o post rende contra a mediana do próprio autor (de 0,25 a 8).
  "author_ratio"      real,
  -- Pré-nota que ordena a fila da varredura.
  "pre_score"         real,
  -- Juiz: classe do conteúdo ('demo-visual', 'anuncio-corporativo', …) e nota
  -- de 0 a 10 ("quanto uma pessoa leiga pararia para ver").
  "judge_class"       text,
  "judge_score"       real,
  -- Conferência visual dos quadros do clipe: a resposta (texto/JSON) e a classe.
  "clip_check"        text,
  "clip_class"        text,
  -- Montagens que falharam por falta de legenda. Com 2 o candidato perde
  -- prioridade e com 3 sai da fila automática (o clique manual não muda).
  "legend_failures"   integer NOT NULL DEFAULT 0,
  "updated_at"        timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "viral_candidate_signals_candidate_id_viral_candidates_id_fk"
    FOREIGN KEY ("candidate_id") REFERENCES "viral_candidates" ("id") ON DELETE CASCADE
);
