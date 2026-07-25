-- M-182 — PAUTA DE COMENTÁRIOS (comment_drafts): motor descobre posts em alta
-- do nicho, escreve um rascunho de comentário e entrega na pauta diária.
-- O FUNDADOR lê, ajusta, COPIA e comenta MANUALMENTE — o Postador NUNCA comenta
-- por ele (automação de comentário é proibida pela Meta / shadowban).
--
-- APLICAR NO SUPABASE/NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering).
-- Esta migration é ADITIVA PURA e idempotente (IF NOT EXISTS em tudo).
-- O orquestrador aplica; o agente apenas escreve o .sql.

CREATE TABLE IF NOT EXISTS "comment_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- Dono da pauta — particionamento por usuário (IDOR).
  "user_id" text NOT NULL,
  -- Conta social vinculada (o nicho orienta a descoberta do motor).
  "social_account_id" text NOT NULL,
  -- 'instagram' | 'x' — rede onde o post-fonte foi encontrado.
  "source_platform" text NOT NULL,
  -- Link do post original (o fundador abre pra comentar manualmente).
  "source_url" text NOT NULL,
  -- @autor do post-fonte.
  "source_author" text,
  -- Título/trecho do post-fonte (contexto no card da pauta).
  "source_title" text,
  -- Curtidas do post-fonte (sinal de engajamento).
  "source_likes" integer,
  -- Comentários do post-fonte.
  "source_comments" integer,
  -- Thumbnail do post-fonte.
  "thumbnail_url" text,
  -- Rascunho de comentário escrito pela IA (editável no card).
  "comment_draft" text NOT NULL,
  -- 'new' | 'used' | 'dismissed'
  "status" text NOT NULL DEFAULT 'new',
  -- Quando o rascunho foi copiado+usado (null enquanto new/dismissed).
  "used_at" timestamp with time zone,
  -- Quando o motor descobriu este post — ordena a pauta diária.
  "discovered_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

-- Query quente da pauta: rascunhos 'new' do usuário, mais recentes primeiro.
CREATE INDEX IF NOT EXISTS "comment_drafts_user_status_discovered_idx"
  ON "comment_drafts" ("user_id", "status", "discovered_at");

--> statement-breakpoint

-- Dedup: o motor não duplica o mesmo post-fonte pra um mesmo usuário.
CREATE UNIQUE INDEX IF NOT EXISTS "comment_drafts_user_source_url_idx"
  ON "comment_drafts" ("user_id", "source_url");
