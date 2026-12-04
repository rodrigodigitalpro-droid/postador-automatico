-- 0029_p0009_produtor.sql
--
-- P-0009/T-02 — o PRODUTOR do Playbook de @inteligenciafelix (§8.18.3, §8.18.4,
-- §8.18.5). Só para a conta do dono, com parametros_marca preenchido e
-- OWNER_REGIME=playbook; cliente do SaaS não muda.
--
-- APLICAR NO BANCO ANTES DO DEPLOY (node web/scripts/apply-migrations.mjs):
-- o Drizzle passa a selecionar as colunas novas de publications e
-- social_accounts.
-- Aditiva pura e idempotente (IF NOT EXISTS em tudo).

-- §8.18.3 — o bloco de parâmetros da marca (§8.10 + bloco do produtor), por conta.
ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "parametros_marca" jsonb;

-- §8.18.4 — marcas por post que faltavam (§8.11).
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "origem" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "pauta_id" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "capturas" jsonb;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "conferencia_marca" jsonb;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "marcas_video" jsonb;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "marcas_imagem" jsonb;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "fase_video" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "voz_ligada" boolean;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "voz_id" text;
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "ai_label_required" boolean DEFAULT false NOT NULL;

-- Uma vaga, um post: a corrida entre o cron e a guarda nunca gera dois.
CREATE TABLE IF NOT EXISTS "produtor_vagas" (
  "id"                text PRIMARY KEY NOT NULL,
  "social_account_id" text NOT NULL,
  "rede"              text NOT NULL,
  "data_brt"          text NOT NULL,
  "vaga"              text NOT NULL,
  -- reservada | montando | pronta | falhou
  "status"            text NOT NULL,
  "publication_id"    text,
  "motivo"            text,
  "criado_em"         timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "produtor_vagas_conta_rede_data_vaga_idx"
  ON "produtor_vagas" ("social_account_id", "rede", "data_brt", "vaga");

-- O Banco de Pautas legível pelo robô (carga por script, sem texto [INVENTADO]).
CREATE TABLE IF NOT EXISTS "brand_pautas" (
  "id"            text PRIMARY KEY NOT NULL,
  "linha"         text NOT NULL,
  "formatos"      jsonb NOT NULL,
  "molde"         text,
  "gancho"        text,
  "semente_tipo"  text,
  "semente_url"   text,
  "fontes"        jsonb,
  "ferramenta"    text,
  "texto_threads" text,
  "fecho"         text,
  -- ativa | pausada | aguarda_grade_b
  "status"        text NOT NULL DEFAULT 'ativa',
  "usada_em"      timestamp with time zone,
  "criado_em"     timestamp with time zone DEFAULT now() NOT NULL
);

-- §8.18.5 — o ensaio do produtor (nada lê esta tabela para decidir publicação).
CREATE TABLE IF NOT EXISTS "ensaio_produtor" (
  "id"                text PRIMARY KEY NOT NULL,
  "social_account_id" text NOT NULL,
  "etapa"             integer NOT NULL,
  "rede"              text NOT NULL,
  "formato"           text NOT NULL,
  "linha"             text NOT NULL,
  "molde"             text,
  "pauta_id"          text,
  "vaga_data"         text,
  "texto"             text,
  "legenda"           text,
  "slides"            jsonb,
  "media_caminhos"    jsonb,
  "marcas"            jsonb,
  "conferencia"       jsonb,
  "bloqueado"         boolean NOT NULL DEFAULT false,
  "motivo"            text,
  "gemini_chamadas"   integer NOT NULL DEFAULT 0,
  "duracao_ms"        integer,
  "criado_em"         timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "ensaio_produtor_conta_idx" ON "ensaio_produtor" ("social_account_id", "criado_em");

-- §8.18.3 — RB65: toda mudança de parâmetro.
CREATE TABLE IF NOT EXISTS "parametros_marca_historico" (
  "id"                text PRIMARY KEY NOT NULL,
  "social_account_id" text NOT NULL,
  "chave"             text NOT NULL,
  "antes"             jsonb,
  "depois"            jsonb,
  "regra"             text,
  "numero"            text,
  "quem"              text NOT NULL,
  "criado_em"         timestamp with time zone DEFAULT now() NOT NULL
);
