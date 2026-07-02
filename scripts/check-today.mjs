import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`
  SELECT id, auto_publish_mode, default_platforms, schedule_times, posts_per_day
  FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
console.log("CONTA:", JSON.stringify(acct, null, 1));

const pubs = await sql`
  SELECT format, status, target_platforms, failure_reason,
         to_char(created_at,'MM-DD HH24:MI') created,
         to_char(published_at,'MM-DD HH24:MI') published,
         to_char(scheduled_for,'MM-DD HH24:MI') scheduled
  FROM publications
  WHERE social_account_id=${acct.id} AND created_at > now() - interval '40 hours'
  ORDER BY created_at DESC`;
console.log("\n=== PUBLICAÇÕES (últimas ~40h) ===");
for (const p of pubs) {
  console.log(`[${p.status}] ${p.format} | redes=${p.target_platforms ?? "?"} | criado ${p.created} | pub ${p.published ?? "-"} | agend ${p.scheduled ?? "-"}${p.failure_reason ? " | FALHA: "+p.failure_reason : ""}`);
}
console.log("\nAGORA (UTC):", new Date().toISOString());
