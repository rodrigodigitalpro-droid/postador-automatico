-- M-111 — RADAR DE VIRAIS (viral_candidates): descoberta automática diária de
-- vídeos virais de IA prontos pra RECONTEXTUALIZAR (tweet-reel).
--
-- APLICAR NO NEON À MÃO, ANTES DO DEPLOY (regra drizzle-migration-ordering):
-- o schema.ts (web/db + espelho src/db) já foi atualizado para conter a tabela
-- `viral_candidates`. Se o deploy subir antes deste SQL, o SELECT do painel/motor
-- veria uma tabela que ainda não existe no banco e quebraria. Aplique este SQL
-- primeiro, confirme no Neon, só então faça o deploy. NÃO rode drizzle-kit push
-- a partir do motor.
--
-- SEGURANÇA EDITORIAL: esta tabela só guarda CANDIDATOS descobertos. Conteúdo de
-- terceiros NUNCA publica automaticamente — virar reel exige ação humana no
-- painel, e a publication resultante entra como 'pending'.

-- pgcrypto fornece gen_random_uuid() (defaultRandom do Drizzle). Já costuma
-- estar habilitado no Neon, mas garantimos de forma idempotente.
-- gen_random_uuid() é BUILT-IN no PG 13+ (Neon roda 15+): a extensão
-- pgcrypto seria desnecessária e o CREATE EXTENSION pode falhar por privilégio.

CREATE TABLE IF NOT EXISTS "viral_candidates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- dono do radar (v1: só o fundador, via env VIRAL_RADAR_USER_ID)
  "user_id" text NOT NULL,
  -- 'reddit' | 'youtube' | 'manual'
  "source_platform" text NOT NULL,
  -- permalink/watch?v= da fonte — creditado na legenda + chave de dedup
  "source_url" text NOT NULL,
  -- mp4 direto (Reddit fallback_url) quando conhecido; NULL = resolver depois
  "video_url" text,
  -- trilha DASH separada do Reddit (vídeo vem sem áudio), se derivável
  "audio_url" text,
  "title" text,
  -- 'u/fulano' (Reddit) ou nome do canal (YouTube)
  "author" text,
  -- upvotes (Reddit) / views (YouTube)
  "score" integer DEFAULT 0,
  "thumbnail_url" text,
  -- recontextualização PT-BR sugerida (NULL sob 429 — painel deixa escrever)
  "suggested_phrase" text,
  -- 'new' | 'building' | 'used' | 'dismissed' | 'failed'
  "status" text DEFAULT 'new' NOT NULL,
  "fail_reason" text,
  "used_publication_id" text,
  "discovered_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- Query quente do painel/cron: candidatos de um usuário por status, mais
-- recentes primeiro (fila de triagem + aplicação do cap por idade).
CREATE INDEX IF NOT EXISTS "viral_candidates_user_status_discovered_idx"
  ON "viral_candidates" ("user_id", "status", "discovered_at");

--> statement-breakpoint
-- Dedup no BANCO (review M-111): o cron e o candidato manual dedupavam só na
-- aplicação — dois runs sobrepostos ou o mesmo link colado 2x criavam duplicata.
CREATE UNIQUE INDEX IF NOT EXISTS "viral_candidates_user_source_url_idx"
	ON "viral_candidates" ("user_id", "source_url");
