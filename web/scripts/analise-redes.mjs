/**
 * Diagnóstico SOMENTE-LEITURA do desempenho por rede.
 * Pedido do fundador (30/07): "analise todos os dados de todas as redes e veja
 * como podemos melhorar os resultados".
 *
 * Nenhum UPDATE/INSERT/DELETE. Só SELECT agregado.
 */
import postgres from "postgres";
import { readFileSync } from "node:fs";

const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const url = env
  .match(/^DATABASE_URL=(.+)$/m)?.[1]
  ?.trim()
  .replace(/^["']|["']$/g, "");
const sql = postgres(url, { prepare: false });

const out = {};

// 1. Alcance por REDE — o que de fato saiu em cada uma, e o que falhou.
out.targetsPorRede = await sql`
  SELECT t.platform, t.status, count(*)::int AS n
  FROM publication_targets t
  JOIN publications p ON p.id = t.publication_id
  WHERE p.created_at > now() - interval '90 days'
  GROUP BY t.platform, t.status
  ORDER BY t.platform, n DESC`;

// 2. Motivos de falha por rede (o "0 visualizações" pode ser "nunca publicou").
out.falhasPorRede = await sql`
  SELECT t.platform, left(coalesce(t.failure_reason, '?'), 110) AS motivo, count(*)::int AS n
  FROM publication_targets t
  JOIN publications p ON p.id = t.publication_id
  WHERE t.status <> 'published' AND p.created_at > now() - interval '90 days'
  GROUP BY t.platform, motivo
  ORDER BY n DESC LIMIT 25`;

// 3. Métricas agregadas por FORMATO (só IG/Threads têm coleta hoje).
out.desempenhoPorFormato = await sql`
  SELECT p.format,
         count(*)::int AS posts,
         count(p.reach)::int AS com_metrica,
         round(avg(p.reach))::int AS reach_medio,
         round(avg(p.likes))::int AS likes_medio,
         round(avg(p.comments))::int AS comments_medio,
         round(avg(p.saves))::int AS saves_medio,
         round(avg(p.shares))::int AS shares_medio
  FROM publications p
  WHERE p.status = 'published' AND p.published_at > now() - interval '90 days'
  GROUP BY p.format ORDER BY posts DESC`;

// 4. Linha do tempo semanal — o engajamento está subindo mesmo?
out.porSemana = await sql`
  SELECT to_char(date_trunc('week', p.published_at AT TIME ZONE 'America/Sao_Paulo'), 'DD/MM') AS semana,
         count(*)::int AS posts,
         round(avg(p.reach))::int AS reach_medio,
         round(avg(p.likes))::int AS likes_medio,
         sum(coalesce(p.saves,0))::int AS saves,
         sum(coalesce(p.shares,0))::int AS shares
  FROM publications p
  WHERE p.status = 'published' AND p.published_at > now() - interval '90 days'
  GROUP BY 1 ORDER BY min(p.published_at)`;

// 5. Os melhores e os piores, com o que os distingue.
out.top10 = await sql`
  SELECT to_char(p.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS quando,
         p.format, p.reach, p.likes, p.comments, p.saves, p.shares,
         p.target_platforms, left(p.caption, 95) AS legenda
  FROM publications p
  WHERE p.status = 'published' AND p.reach IS NOT NULL
  ORDER BY (coalesce(p.likes,0) + 2*coalesce(p.comments,0) + 3*coalesce(p.saves,0) + 3*coalesce(p.shares,0)) DESC
  LIMIT 10`;

out.piores10 = await sql`
  SELECT to_char(p.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS quando,
         p.format, p.reach, p.likes, p.comments, p.saves, p.shares,
         p.target_platforms, left(p.caption, 95) AS legenda
  FROM publications p
  WHERE p.status = 'published' AND p.reach IS NOT NULL
  ORDER BY (coalesce(p.likes,0) + 2*coalesce(p.comments,0) + 3*coalesce(p.saves,0) + 3*coalesce(p.shares,0)) ASC
  LIMIT 10`;

// 6. Crescimento de seguidores (só IG/Threads são rastreados).
out.seguidores = await sql`
  SELECT sa.platform, fs.captured_date, fs.followers
  FROM follower_snapshots fs
  JOIN social_accounts sa ON sa.id = fs.social_account_id
  WHERE fs.captured_date > to_char(now() - interval '60 days', 'YYYY-MM-DD')
  ORDER BY sa.platform, fs.captured_date`;

// 7. Contas conectadas e configuração vigente.
out.contas = await sql`
  SELECT platform, platform_username, is_active, auto_publish_mode,
         default_platforms, posts_per_day, schedule_times,
         to_char(token_expires_at, 'DD/MM/YYYY') AS token_expira
  FROM social_accounts ORDER BY platform`;

// 8. YouTube especificamente: temos algum media id gravado?
out.youtubeAlvos = await sql`
  SELECT t.status, count(*)::int AS n,
         count(t.platform_media_id)::int AS com_video_id,
         min(to_char(t.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')) AS primeiro,
         max(to_char(t.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')) AS ultimo
  FROM publication_targets t WHERE t.platform = 'youtube' GROUP BY t.status`;

out.tiktokAlvos = await sql`
  SELECT t.status, count(*)::int AS n,
         count(t.platform_media_id)::int AS com_video_id,
         min(to_char(t.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')) AS primeiro,
         max(to_char(t.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')) AS ultimo
  FROM publication_targets t WHERE t.platform = 'tiktok' GROUP BY t.status`;

console.log(JSON.stringify(out, null, 1));
await sql.end();
